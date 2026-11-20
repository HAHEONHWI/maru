import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { DATABASE_FILENAME, dataPaths } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import { KEY_BYTES } from "../secrets/format.js";
import { CREDENTIAL_NAME } from "../secrets/names.js";
import { secretsFile } from "../secrets/store.js";

const CANARY = "sk-test-canary-adapter-7c41f0a9";

const daemons: RunningDaemon[] = [];
const extra: DatabaseSync[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const db of extra.splice(0)) db.close();
  for (const daemon of daemons.splice(0)) await daemon.close();
  for (const server of servers.splice(0)) await close(server);
  removeTempHomes();
});

describe("worker adapters", () => {
  it("mirrors a cloud agent into the Worker row with no client connected", async () => {
    const world = await boot();
    await storeKey(world);
    await startCloudWorker(world, "wrk-cloud");
    await until(() => row(world, "wrk-cloud").progress === "Cursor run running", "the adapter's first pass");
    expect(row(world, "wrk-cloud")).toMatchObject({ status: "running", progress: "Cursor run running" });
    expect(JSON.parse(row(world, "wrk-cloud").adapter ?? "null")).toEqual({
      name: "cursor-cloud",
      agentId: "agent-1",
      everySeconds: 1,
    });
    world.cursor.status = "FINISHED";
    await until(() => row(world, "wrk-cloud").status === "done", "the finished run");
    expect(row(world, "wrk-cloud").progress).toBe("Cursor run finished");
    expect(world.cursor.cancels).toEqual([]);
  });

  it("carries a stop to the provider through the inbox and cancels the Worker", async () => {
    const world = await boot();
    await storeKey(world);
    await startCloudWorker(world, "wrk-stop");
    await until(() => row(world, "wrk-stop").progress === "Cursor run running", "the adapter's first pass");
    await callMethod(world.daemon.socketPath, "worker.stop", { id: "wrk-stop", key: "k-stop" });
    await until(() => world.cursor.cancels.length > 0, "the provider cancel");
    expect(world.cursor.cancels).toEqual([CANARY]);
    await until(() => row(world, "wrk-stop").status === "cancelled", "the cancelled Worker");
    expect(world.cursor.cancels).toEqual([CANARY]);
  });

  it("keeps the adapter key out of every row, event, and log", async () => {
    const world = await boot();
    const stored = await callMethod(world.daemon.socketPath, "adapter.key.set", { name: "cursor-cloud", apiKey: CANARY });
    expect(stored).toEqual({ name: "cursor-cloud", configured: true });
    await startCloudWorker(world, "wrk-key");
    await until(() => row(world, "wrk-key").progress === "Cursor run running", "the adapter's first pass");
    await callMethod(world.daemon.socketPath, "worker.stop", { id: "wrk-key", key: "k-stop-key" });
    await until(() => row(world, "wrk-key").status === "cancelled", "the cancelled Worker");
    for (const table of ["workers", "messages", "events", "approvals", "audit", "settings", "accounts", "conversations"]) {
      expect(dump(world.db, table), table).not.toContain(CANARY);
    }
    const paths = dataPaths(world.dataDir);
    expect(leaks(paths.logFile)).toBe(false);
    expect(leaks(secretsFile(world.dataDir))).toBe(false);
    expect(leaks(paths.databasePath)).toBe(false);
    expect(leaks(`${paths.databasePath}-wal`)).toBe(false);
  });

  it("waits at needs-input until the key is set, then starts the adapter", async () => {
    const world = await boot({ locked: true });
    await startCloud(world, "wrk-locked");
    expect(row(world, "wrk-locked")).toMatchObject({
      status: "needs-input",
      progress: "adapter key missing: maru adapter key set cursor-cloud",
    });
    expect(world.cursor.hits).toBe(0);
    await postUnlock(world.daemon.socketPath, PASSPHRASE);
    expect(row(world, "wrk-locked").status).toBe("needs-input");
    await callMethod(world.daemon.socketPath, "adapter.key.set", { name: "cursor-cloud", apiKey: CANARY });
    await until(() => row(world, "wrk-locked").progress === "Cursor run running", "the adapter after the key");
    expect(row(world, "wrk-locked").status).toBe("running");
  });

  it("finishes a Worker as failed when the adapter exits non-zero", async () => {
    const world = await boot();
    await storeKey(world);
    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-gone",
      title: "Cursor agent",
      kind: "cloud-agent",
      prompt: "fix the build",
      bot: "bot-1",
      adapter: { name: "cursor-cloud", agentId: "agent-missing", everySeconds: 1 },
    });
    await until(() => row(world, "wrk-gone").status === "failed", "the failed Worker");
    expect(row(world, "wrk-gone").progress).toBe("adapter exited with code 1");
  });
});

interface World {
  readonly daemon: RunningDaemon;
  readonly dataDir: string;
  readonly db: DatabaseSync;
  readonly cursor: FakeCursor;
}

interface FakeCursor {
  base: string;
  status: string;
  hits: number;
  readonly cancels: string[];
}

async function boot(options: { readonly locked?: boolean } = {}): Promise<World> {
  const { home, dataDir } = tempHome();
  const cursor = await fakeCursor();
  const credentials = join(home, "credentials");
  mkdirSync(credentials, { recursive: true });
  const env: NodeJS.ProcessEnv = options.locked === true ? {} : { CREDENTIALS_DIRECTORY: credentials };
  if (options.locked !== true) writeFileSync(join(credentials, CREDENTIAL_NAME), randomBytes(KEY_BYTES), { mode: 0o600 });
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    env,
    runEnv: { ...process.env, CURSOR_API_BASE: cursor.base },
    stderr: () => undefined,
  });
  daemons.push(daemon);
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  extra.push(db);
  await callMethod(daemon.socketPath, "bot.create", { id: "bot-1", name: "Bot" });
  return { daemon, dataDir, db, cursor };
}

async function storeKey(world: World): Promise<void> {
  await callMethod(world.daemon.socketPath, "adapter.key.set", { name: "cursor-cloud", apiKey: CANARY });
}

async function startCloud(world: World, id: string, agentId = "agent-1"): Promise<void> {
  const worker = await callMethod(world.daemon.socketPath, "worker.start", {
    id,
    title: "Cursor agent",
    kind: "cloud-agent",
    prompt: "fix the build",
    bot: "bot-1",
    adapter: { name: "cursor-cloud", agentId, everySeconds: 1 },
  });
  expect(worker.id).toBe(id);
  expect(worker.status).toBe("running");
}

async function startCloudWorker(world: World, id: string): Promise<void> {
  await startCloud(world, id);
}

async function fakeCursor(): Promise<FakeCursor> {
  const cursor: FakeCursor = { base: "", status: "RUNNING", hits: 0, cancels: [] };
  const server = createServer((request, response) => {
    cursor.hits += 1;
    const url = request.url ?? "";
    const bearer = request.headers.authorization ?? "";
    const key = bearer.startsWith("Bearer ") ? bearer.slice("Bearer ".length) : "";
    if (key.length === 0) {
      response.statusCode = 401;
      response.end("{}");
      return;
    }
    if (request.method === "POST" && url === "/v1/agents/agent-1/runs/run-1/cancel") {
      cursor.cancels.push(key);
      response.setHeader("content-type", "application/json");
      response.end("{}");
      return;
    }
    if (request.method === "POST" && url === "/v1/agents/agent-1/runs") {
      response.setHeader("content-type", "application/json");
      response.end("{}");
      return;
    }
    if (request.method === "GET" && url === "/v1/agents/agent-1") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ latestRunId: "run-1", url: "https://cursor.example/agents/agent-1" }));
      return;
    }
    if (request.method === "GET" && url === "/v1/agents/agent-1/runs/run-1") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ id: "run-1", status: cursor.status }));
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  cursor.base = `http://127.0.0.1:${String(address.port)}`;
  return cursor;
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

function row(world: World, id: string): { status: string; progress: string | null; adapter: string | null } {
  const found = world.db.prepare("SELECT status, progress, adapter FROM workers WHERE id = ?").get(id);
  if (found === undefined) throw new Error(`no worker ${id}`);
  return {
    status: text(found, "status"),
    progress: textOrNull(found, "progress"),
    adapter: textOrNull(found, "adapter"),
  };
}

function dump(db: DatabaseSync, table: string): string {
  return JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all());
}

function leaks(file: string): boolean {
  try {
    return readFileSync(file).includes(CANARY);
  } catch {
    return false;
  }
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}
