import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "./token.js";
import { createBot, listBots, updateConversationSettings } from "../bots/bots.js";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { readConversationPage } from "../conversations/messages.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { migrate, openDatabase } from "../db/database.js";
import { text } from "../db/rows.js";
import { sendConversation, setToolRunner, unavailableTool, type LoopHost } from "../loop/engine.js";
import { botFolder } from "../permissions/paths.js";
import type { FailureClass, ModelEvent, ModelRequest, Provider, ProviderAccount } from "../providers/index.js";
import { Hub, type Subscriber } from "../protocol/hub.js";
import { newKey, pairOver, TestClient } from "../protocol/test-client.test-util.js";
import type { SecretStore } from "../secrets/store.js";
import { installToolRunner } from "../tools/run.js";
import { allowCleared, resolveApproval, expireDue } from "./store.js";

const turns: string[] = [];
const dbs: DatabaseSync[] = [];
const running: RunningDaemon[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const client of clients.splice(0)) client.close();
  for (const daemon of running.splice(0)) await daemon.close();
  setToolRunner(unavailableTool);
  for (const db of dbs.splice(0)) db.close();
  removeTempHomes();
});

describe("approvals", () => {
  it("runs an approved shell once and does not run a denied one", async () => {
    const fixture = openLoop();
    const allowed = join(fixture.folder, "effect.txt");
    const denied = join(fixture.folder, "denied.txt");

    await askShell(fixture, `printf x >> ${allowed}`, (id) => {
      resolveApproval(fixture.db, fixture.host.hub, id, "allow-once", "local", "local", new Date().toISOString());
      resolveApproval(fixture.db, fixture.host.hub, id, "deny", "local", "local", new Date().toISOString());
    });
    expect(readFileSync(allowed, "utf8")).toBe("x");
    expect(states(fixture.left)).toEqual(["pending", "allowed"]);
    expect(states(fixture.right)).toEqual(["pending", "allowed"]);
    expect(actions(fixture.db)).toEqual(expect.arrayContaining(["tool.ask", "tool.allow-once"]));

    await askShell(fixture, `printf x >> ${denied}`, (id) => {
      resolveApproval(fixture.db, fixture.host.hub, id, "deny", "local", "local", new Date().toISOString());
    });
    expect(existsSync(denied)).toBe(false);
    expect(states(fixture.left).filter((state) => state === "denied").length).toBeGreaterThan(0);
  });

  it("runs a waiting call when the conversation switches to Full access, and leaves it waiting otherwise", async () => {
    const fixture = openLoop();
    const effect = join(fixture.folder, "effect.txt");
    const now = (): string => new Date().toISOString();

    const sent = sendConversation(fixture.host, {
      conversation: fixture.conversationId,
      id: randomUUID(),
      text: `printf x >> ${effect}`,
    });
    const id = await pendingId(fixture.db, sent.turn);
    expect(await allowCleared(fixture.db, fixture.host.hub, now())).toBe(0);
    expect(existsSync(effect)).toBe(false);

    updateConversationSettings(
      fixture.db,
      { conversation: fixture.conversationId, key: randomUUID(), permission: "full", confirm: "full-access" },
      now(),
    );
    expect(await allowCleared(fixture.db, fixture.host.hub, now())).toBe(1);
    await settled(fixture.db, sent.turn);

    expect(readFileSync(effect, "utf8")).toBe("x");
    const row = fixture.db.prepare("SELECT status, decided_by FROM approvals WHERE id = ?").get(id);
    expect(row).toMatchObject({ status: "allow-once", decided_by: null });
    expect(actions(fixture.db)).toEqual(expect.arrayContaining(["tool.ask", "tool.allow"]));
    expect(await allowCleared(fixture.db, fixture.host.hub, now())).toBe(0);
  });

  it("expires an unanswered approval as deny and does not run the tool", async () => {
    const fixture = openLoop();
    const target = join(fixture.folder, "expired.txt");
    await askShell(fixture, `printf x >> ${target}`, (id) => {
      const row = fixture.db.prepare("SELECT expires_at FROM approvals WHERE id = ?").get(id);
      if (row === undefined) throw new Error("missing approval");
      expireDue(fixture.db, fixture.host.hub, text(row, "expires_at"));
    });
    expect(existsSync(target)).toBe(false);
    const frame = fixture.left.filter((event) => event.event === "approval").at(-1);
    expect(frame?.event).toBe("approval");
    if (frame?.event === "approval") expect(frame.data.state).toBe("expired");
    const turn = fixture.db.prepare("SELECT status, status_text FROM turns ORDER BY started_at DESC LIMIT 1").get();
    if (turn === undefined) throw new Error("missing turn");
    expect(text(turn, "status")).toBe("done");
    expect(turn["status_text"]).toBeNull();
  });

  it("refuses a turn token used on another conversation and posts into its own", async () => {
    const daemon = await serve();
    const botA = await callMethod(daemon.socketPath, "bot.create", { id: "bot-a", name: "A" });
    const botB = await callMethod(daemon.socketPath, "bot.create", { id: "bot-b", name: "B" });
    const listed = await callMethod(daemon.socketPath, "bot.list", {});
    const conversationA = listed.conversations.find((item) => item.bot === botA.id)?.id;
    const conversationB = listed.conversations.find((item) => item.bot === botB.id)?.id;
    if (conversationA === undefined || conversationB === undefined) throw new Error("missing conversation");
    const turnId = trackTurn();
    insertTurn(daemon.dataDir, turnId, conversationA);
    const token = beginTurnToken({ turnId, botId: botA.id, conversationId: conversationA });
    const env = { MARU_HOME: daemon.dataDir, [TURN_TOKEN_ENV]: token };

    await expect(
      callMethod(daemon.socketPath, "conversation.post", {
        id: "post-other",
        text: "nope",
        key: "key-other",
        post: "progress",
        conversation: conversationB,
      }, undefined, env),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      callMethod(daemon.socketPath, "conversation.read", { conversation: conversationB }, undefined, env),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      callMethod(daemon.socketPath, "device.list", {}, undefined, { MARU_HOME: daemon.dataDir, [TURN_TOKEN_ENV]: "not-a-token" }),
    ).rejects.toMatchObject({ code: "unauthorized" });

    const posted = await callMethod(daemon.socketPath, "conversation.post", {
      id: "post-own",
      text: "working",
      key: "key-own",
      post: "progress",
    }, undefined, env);
    expect(posted.message).toBe("post-own");
    const quiet = await callMethod(daemon.socketPath, "conversation.post", {
      id: "post-quiet",
      text: "",
      key: "key-quiet",
      post: "quiet",
    }, undefined, env);
    expect(quiet.message).toBeNull();

    const sent = await run(["send", "--progress", "from the cli"], { env, home: daemon.home });
    expect(sent.exitCode).toBe(0);
    const hushed = await run(["send", "--quiet"], { env, home: daemon.home });
    expect(hushed.exitCode).toBe(0);
    const page = readPage(daemon.dataDir, conversationA);
    const posts = page.messages.filter((message) => message.kind === "assistant");
    expect(posts.map((message) => message.post)).toEqual(["progress", "progress"]);
    expect(posts.map((message) => message.text)).toEqual(["working", "from the cli"]);
    const afterQuiet = await callMethod(daemon.socketPath, "bot.list", {});
    expect(afterQuiet.conversations.find((item) => item.id === conversationA)?.unread).toBe(0);

    const folder = botFolder(daemon.dataDir, botA.id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "note.txt"), "hello file");
    const filed = await run(["send", "--file", join(folder, "note.txt"), "notes"], { env, home: daemon.home });
    expect(filed.exitCode).toBe(0);
    writeFileSync(join(daemon.home, "outside.txt"), "nope");
    const escaped = await run(["send", "--file", join(daemon.home, "outside.txt")], { env, home: daemon.home });
    expect(escaped.exitCode).not.toBe(0);
    const again = readPage(daemon.dataDir, conversationA);
    const postedFile = again.messages.find((message) => message.kind === "assistant" && message.post === "file");
    if (postedFile?.kind !== "assistant") throw new Error("missing file post");
    expect(postedFile.text).toBe("notes");
    expect(postedFile.attachments).toMatchObject([{ name: "note.txt", type: "text/plain", size: 10 }]);
    const afterFile = await callMethod(daemon.socketPath, "bot.list", {});
    expect(afterFile.conversations.find((item) => item.id === conversationA)?.unread).toBe(1);
    writeFileSync(join(folder, "report.html"), "<!doctype html><title>Report</title><p>hi</p>");
    const report = await run(["send", "--file", "report.html"], { env, home: daemon.home });
    expect(report.exitCode).toBe(0);
    const reportPost = readPage(daemon.dataDir, conversationA).messages.find(
      (message) => message.kind === "assistant" && message.text === "report.html",
    );
    if (reportPost?.kind !== "assistant") throw new Error("missing report post");
    expect(reportPost.attachments).toMatchObject([{ name: "report.html", type: "text/html", size: 45 }]);
    const media = reportPost.attachments[0]?.media ?? "";
    expect(readFileSync(join(daemon.dataDir, "media", media.slice(0, 2), media), "utf8")).toContain("<title>Report</title>");
    mkdirSync(join(folder, "sub"));
    const folderPost = await run(["send", "--file", "sub"], { env, home: daemon.home });
    expect(folderPost.exitCode).not.toBe(0);

    const missing = await run(["send", "hi"], { env: { MARU_HOME: daemon.dataDir }, home: daemon.home });
    expect(missing.exitCode).toBe(1);
    const usage = await run(["send", "--progress", "--quiet", "hi"], { env, home: daemon.home });
    expect(usage.exitCode).toBe(2);
  });

  it("refuses a settings command from a non-orchestrator and waits when the orchestrator asks", async () => {
    const daemon = await serve();
    await callMethod(daemon.socketPath, "bot.create", { id: "bot-orch", name: "Orch" });
    const listed = await callMethod(daemon.socketPath, "bot.list", {});
    const conversation = listed.conversations.find((item) => item.bot === "bot-orch")?.id;
    if (conversation === undefined) throw new Error("missing conversation");
    const turnId = trackTurn();
    const token = beginTurnToken({ turnId, botId: "bot-orch", conversationId: conversation });
    const env = { MARU_HOME: daemon.dataDir, [TURN_TOKEN_ENV]: token };

    const refused = await run(["device", "pair", "Laptop"], { env, home: daemon.home });
    expect(refused.exitCode).not.toBe(0);
    expect(pendingCount(daemon)).toBe(0);

    const owner = await run(["device", "pair", "Owner"], { env: { MARU_HOME: daemon.dataDir }, home: daemon.home });
    expect(owner.exitCode).toBe(0);
    expect(owner.stdout).toMatch(/^code: /);

    setOrchestrator(daemon);
    const first = await connect(daemon);
    const second = await connect(daemon);
    const pending = run(["device", "pair", "From the bot"], { env, home: daemon.home });
    const asked = await first.waitFor((event) => event.event === "approval" && event.data.state === "pending");
    expect(asked.event).toBe("approval");
    if (asked.event !== "approval") return;
    const seen = await second.waitFor((event) => event.event === "approval" && event.data.id === asked.data.id);
    expect(seen.event).toBe("approval");
    const resolved = await first.call("approval.resolve", { id: asked.data.id, decision: "allow-once", key: "key-allow" });
    expect(resolved.ok).toBe(true);
    const finished = await pending;
    expect(finished.exitCode).toBe(0);
    expect(finished.stdout).toMatch(/^code: /);
    await second.waitFor((event) => event.event === "approval" && event.data.id === asked.data.id && event.data.state === "allowed");
    expect(first.events.some((event) => event.event === "approval" && event.data.id === asked.data.id && event.data.state === "allowed")).toBe(true);
    const auditDb = openDatabase(join(daemon.dataDir, DATABASE_FILENAME));
    try {
      expect(actions(auditDb)).toEqual(expect.arrayContaining(["tool.ask", "tool.allow-once", "settings.change"]));
    } finally {
      auditDb.close();
    }

    const again = run(["device", "pair", "Denied"], { env, home: daemon.home });
    const asking = await first.waitFor(
      (event) => event.event === "approval" && event.data.state === "pending" && event.data.id !== asked.data.id,
    );
    if (asking.event !== "approval") throw new Error("missing approval");
    const denied = await second.call("approval.resolve", { id: asking.data.id, decision: "deny", key: "key-deny" });
    expect(denied.ok).toBe(true);
    const stopped = await again;
    expect(stopped.exitCode).not.toBe(0);
    await first.waitFor((event) => event.event === "approval" && event.data.id === asking.data.id && event.data.state === "denied");
    const devices = await callMethod(daemon.socketPath, "device.list", {});
    expect(devices.devices).toHaveLength(3);
    expect(devices.devices.some((device) => device.kind === "primary")).toBe(true);
  });
});

interface LoopFixture {
  readonly db: DatabaseSync;
  readonly host: LoopHost;
  readonly folder: string;
  readonly conversationId: string;
  readonly left: EventFrame[];
  readonly right: EventFrame[];
}

function openLoop(): LoopFixture {
  const { dataDir } = tempHome();
  mkdirSync(dataDir, { recursive: true });
  const db = openDatabase(join(dataDir, "loop.db"));
  dbs.push(db);
  migrate(db);
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run();
  createBot(db, { id: "bot-1", name: "Bot", chain: [{ account: "acct-1", model: "model-a" }] }, new Date().toISOString());
  const conversationId = listBots(db).conversations[0]?.id;
  if (conversationId === undefined) throw new Error("no conversation");
  const host = makeHost(db);
  installToolRunner({ db, dataDir });
  const left: EventFrame[] = [];
  const right: EventFrame[] = [];
  host.hub.add(subscriber(left));
  host.hub.add(subscriber(right));
  return { db, host, folder: botFolder(dataDir, "bot-1"), conversationId, left, right };
}

async function askShell(fixture: LoopFixture, command: string, decide: (id: string) => void): Promise<void> {
  const sent = sendConversation(fixture.host, { conversation: fixture.conversationId, id: randomUUID(), text: command });
  const id = await pendingId(fixture.db, sent.turn);
  const before = fixture.left.length;
  decide(id);
  await settled(fixture.db, sent.turn);
  expect(fixture.left.length).toBeGreaterThan(before);
}

function makeHost(db: DatabaseSync): LoopHost {
  return {
    db,
    hub: new Hub(db),
    secrets: memorySecrets(),
    fetch: () => Promise.reject(new Error("fetch was not used")),
    now: () => new Date(),
    loadProvider: () => Promise.resolve({ provider: scripted(), account: accountFor() }),
    tools: [{ name: "shell", description: "Run a command", parameters: { type: "object" } }],
  };
}

function scripted(): Provider {
  return {
    wire: "messages",
    models: () => Promise.resolve({ models: [], builtIn: false }),
    stream: (request) => {
      const latest = request.messages.at(-1);
      if (latest?.role === "tool") return answer("done");
      return events([
        {
          type: "tool_call",
          call: { id: randomUUID(), name: "shell", arguments: JSON.stringify({ command: userText(request) }) },
        },
        { type: "done", stop: "tool_use", rawStop: "tool_use", refusal: "", output: [], error: undefined },
      ]);
    },
    classify: (error): FailureClass => ({
      failure: "network",
      action: "retry",
      retryAfterSeconds: null,
      message: error instanceof Error ? error.message : "failed",
    }),
  };
}

function userText(request: ModelRequest): string {
  for (let index = request.messages.length - 1; index >= 0; index -= 1) {
    const message = request.messages[index];
    if (message !== undefined && message.role === "user") return message.text;
  }
  return "true";
}

function events(list: readonly ModelEvent[]): AsyncIterable<ModelEvent> {
  return {
    [Symbol.asyncIterator]() {
      let index = 0;
      return {
        next(): Promise<IteratorResult<ModelEvent>> {
          const value = list[index];
          index += 1;
          if (value === undefined) return Promise.resolve({ done: true, value: undefined });
          return Promise.resolve({ done: false, value });
        },
      };
    },
  };
}

function answer(body: string): AsyncIterable<ModelEvent> {
  return events([
    { type: "text", text: body },
    { type: "done", stop: "end", rawStop: "end", refusal: "", output: [], error: undefined },
  ]);
}

function accountFor(): ProviderAccount {
  return {
    id: "acct-1",
    provider: "anthropic",
    wire: "messages",
    baseUrl: "https://example.test/v1",
    apiKey: "test-key",
  };
}

function memorySecrets(): SecretStore {
  return {
    filePath: "memory",
    source: () => "unlock",
    locked: () => false,
    reason: () => "",
    put: () => Promise.resolve(),
    get: () => Promise.resolve(null),
    delete: () => Promise.resolve(),
    ids: () => Promise.resolve([]),
    unlock: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}

function subscriber(frames: EventFrame[]): Subscriber {
  return {
    device: randomUUID(),
    sentSeq: 0,
    send: (frame) => {
      frames.push(frame);
    },
    close: () => undefined,
  };
}

function states(frames: readonly EventFrame[]): string[] {
  return frames.flatMap((frame) => (frame.event === "approval" ? [frame.data.state] : []));
}

function actions(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT action FROM audit ORDER BY id")
    .all()
    .map((row) => text(row, "action"));
}

async function pendingId(db: DatabaseSync, turnId: string): Promise<string> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const row = db.prepare("SELECT id FROM approvals WHERE status = 'pending' ORDER BY expires_at DESC LIMIT 1").get();
    if (row !== undefined) return text(row, "id");
    const turn = db.prepare("SELECT status FROM turns WHERE id = ?").get(turnId);
    if (turn !== undefined && text(turn, "status") !== "running") break;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  throw new Error("no pending approval");
}

async function settled(db: DatabaseSync, turnId: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const row = db.prepare("SELECT status FROM turns WHERE id = ?").get(turnId);
    if (row !== undefined && text(row, "status") !== "running") return;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  throw new Error(`turn ${turnId} did not finish`);
}

type DaemonFixture = RunningDaemon & { readonly home: string };

async function serve(): Promise<DaemonFixture> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({ dataDir, port: 0, home, platform: "linux", stderr: () => undefined });
  running.push(daemon);
  return { ...daemon, home };
}

function trackTurn(): string {
  const turnId = randomUUID();
  turns.push(turnId);
  return turnId;
}

function insertTurn(dataDir: string, turnId: string, conversationId: string): void {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    db.prepare(
      `INSERT INTO turns (id, conversation_id, trigger, status, started_at, attempts, queued)
       VALUES (?, ?, 'user', 'running', ?, '[]', 0)`,
    ).run(turnId, conversationId, new Date().toISOString());
  } finally {
    db.close();
  }
}

function setOrchestrator(fixture: DaemonFixture): void {
  const db = openDatabase(join(fixture.dataDir, DATABASE_FILENAME));
  try {
    db.prepare("UPDATE bots SET orchestrator = 1 WHERE id = ?").run("bot-orch");
  } finally {
    db.close();
  }
}

function pendingCount(fixture: DaemonFixture): number {
  const db = openDatabase(join(fixture.dataDir, DATABASE_FILENAME));
  try {
    const row = db.prepare("SELECT count(*) AS n FROM approvals WHERE status = 'pending'").get();
    const n = row?.n;
    return typeof n === "number" ? n : 0;
  } finally {
    db.close();
  }
}

function readPage(dataDir: string, conversation: string): ReturnType<typeof readConversationPage> {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    return readConversationPage(db, { conversation });
  } finally {
    db.close();
  }
}

async function connect(fixture: DaemonFixture): Promise<TestClient> {
  const key = newKey();
  const paired = await run(["device", "pair", `Box ${randomUUID().slice(0, 8)}`], {
    env: { MARU_HOME: fixture.dataDir },
    home: fixture.home,
  });
  expect(paired.exitCode).toBe(0);
  const code = /^code: (\S+)$/m.exec(paired.stdout)?.[1];
  if (code === undefined) throw new Error("no pairing code");
  const response = await pairOver(fixture.port, code, key);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { device: string };
  const client = await TestClient.connect(fixture.port);
  clients.push(client);
  const hello = await client.hello(body.device, key, null);
  expect(hello.ok).toBe(true);
  return client;
}
