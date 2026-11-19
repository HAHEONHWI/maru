import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { createServer, connect, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { permissionBits } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import type { DaemonStatus, JoinState } from "../daemon/status.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { newDeviceKey } from "./files.js";

const quiet = () => undefined;
const running: RunningDaemon[] = [];
const proxies: Proxy[] = [];

afterEach(async () => {
  for (const daemon of running.splice(0).reverse()) await daemon.close();
  for (const proxy of proxies.splice(0)) await proxy.close();
  removeTempHomes();
});

type Joined = RunningDaemon & { status(): DaemonStatus };

interface Proxy {
  readonly port: number;
  down(): void;
  up(): void;
  close(): Promise<void>;
}

async function startProxy(target: number): Promise<Proxy> {
  const open = new Set<Socket>();
  let refusing = false;
  const server: Server = createServer((inbound) => {
    if (refusing) {
      inbound.destroy();
      return;
    }
    const outbound = connect(target, "127.0.0.1");
    open.add(inbound);
    open.add(outbound);
    inbound.pipe(outbound);
    outbound.pipe(inbound);
    const drop = () => {
      inbound.destroy();
      outbound.destroy();
      open.delete(inbound);
      open.delete(outbound);
    };
    inbound.on("error", drop);
    outbound.on("error", drop);
    inbound.on("close", drop);
    outbound.on("close", drop);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  const proxy: Proxy = {
    port: address.port,
    down: () => {
      refusing = true;
      for (const socket of open) socket.destroy();
      open.clear();
    },
    up: () => {
      refusing = false;
    },
    close: () =>
      new Promise((resolve) => {
        proxy.down();
        server.close(() => {
          resolve();
        });
      }),
  };
  proxies.push(proxy);
  return proxy;
}

async function startPrimary(): Promise<RunningDaemon> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({ dataDir, home, port: 0, platform: "linux", env: {}, stderr: quiet });
  running.push(daemon);
  return daemon;
}

async function joinCode(primary: RunningDaemon, kind: "joined" | "client" = "joined"): Promise<string> {
  const issued = await callMethod(primary.socketPath, "device.add", { name: "test-box", kind, key: randomUUID() });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  return issued.code;
}

async function startJoined(
  dataDir: string,
  home: string,
  primary: string,
  extra: { readonly code?: string; readonly events?: EventFrame[] } = {},
): Promise<Joined> {
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    join: primary,
    retryMs: 20,
    stderr: quiet,
    ...(extra.code === undefined ? {} : { code: extra.code }),
    ...(extra.events === undefined ? {} : { onJoinEvent: (frame: EventFrame) => extra.events?.push(frame) }),
  });
  running.push(daemon);
  if (!("status" in daemon)) throw new Error("not a joined daemon");
  return daemon as Joined;
}

async function stop(daemon: RunningDaemon): Promise<void> {
  running.splice(running.indexOf(daemon), 1);
  await daemon.close();
}

async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function linkState(daemon: Joined): JoinState | undefined {
  return daemon.status().join?.state;
}

async function createBot(primary: RunningDaemon, id: string): Promise<void> {
  await callMethod(primary.socketPath, "bot.create", { id, name: id });
}

function botEvents(events: readonly EventFrame[], id: string): EventFrame[] {
  return events.filter((frame) => frame.event === "bot" && frame.data.change === "upsert" && frame.data.bot.id === id);
}

function storedSeqs(events: readonly EventFrame[]): number[] {
  return events.filter((frame) => frame.event !== "message.delta").map((frame) => frame.seq);
}

function expectOnceInOrder(events: readonly EventFrame[]): void {
  const seqs = storedSeqs(events);
  expect(new Set(seqs).size).toBe(seqs.length);
  expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
}

describe("maru serve --join", () => {
  it("joins, drops, and resumes with every event once", async () => {
    const primary = await startPrimary();
    const proxy = await startProxy(primary.port);
    const url = `http://127.0.0.1:${String(proxy.port)}`;
    const { home, dataDir } = tempHome();
    const events: EventFrame[] = [];
    const joined = await startJoined(dataDir, home, url, { code: await joinCode(primary), events });

    await until(() => linkState(joined) === "connected", "connected");
    const device = joined.status().join?.device;
    const { devices } = await callMethod(primary.socketPath, "device.list", {});
    expect(devices.find((item) => item.id === device)).toMatchObject({ kind: "joined", name: "test-box", revoked: false });
    expect(devices.find((item) => item.id === device)?.lastSeenAt).not.toBeNull();

    expect(permissionBits((await stat(join(dataDir, "join.json"))).mode)).toBe(0o600);
    expect(permissionBits((await stat(join(dataDir, "device.key"))).mode)).toBe(0o600);
    expect((await readdir(dataDir)).sort()).toEqual(["config.json", "device.key", "join.json", "logs", "maru.db", "maru.db-shm", "maru.db-wal", "runs", "server.sock", "ssh"].sort());

    await createBot(primary, "bot-a");
    await until(() => botEvents(events, "bot-a").length > 0, "bot-a");

    proxy.down();
    await until(() => linkState(joined) === "offline", "offline");
    await createBot(primary, "bot-b");
    await createBot(primary, "bot-c");
    proxy.up();
    await until(() => botEvents(events, "bot-c").length > 0 && linkState(joined) === "connected", "resume");

    for (const id of ["bot-a", "bot-b", "bot-c"]) expect(botEvents(events, id)).toHaveLength(1);
    expectOnceInOrder(events);
    const newest = Math.max(...storedSeqs(events));
    expect(joined.status().join?.lastSeq).toBe(newest);

    await stop(joined);
    const saved = JSON.parse(await readFile(join(dataDir, "join.json"), "utf8")) as { lastSeq: number };
    expect(saved.lastSeq).toBe(newest);

    await createBot(primary, "bot-d");
    const after: EventFrame[] = [];
    const again = await startJoined(dataDir, home, url, { events: after });
    await until(() => botEvents(after, "bot-d").length > 0, "bot-d after restart");
    expect(botEvents(after, "bot-d")).toHaveLength(1);
    expect(Math.min(...storedSeqs(after))).toBeGreaterThan(newest);
    expectOnceInOrder(after);
    expect(linkState(again)).toBe("connected");

    const status = await run(["status"], { env: { MARU_HOME: dataDir }, home });
    expect(status.stdout).toContain(`joined: ${url}`);
    expect(status.stdout).toContain("link: connected");
  });

  it("disconnects a revoked joined device and does not dial again", async () => {
    const primary = await startPrimary();
    const url = `http://127.0.0.1:${String(primary.port)}`;
    const { home, dataDir } = tempHome();
    const joined = await startJoined(dataDir, home, url, { code: await joinCode(primary) });
    await until(() => linkState(joined) === "connected", "connected");
    const device = joined.status().join?.device ?? "";

    await callMethod(primary.socketPath, "device.revoke", { id: device, key: randomUUID() });
    await until(() => linkState(joined) === "revoked", "revoked");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(linkState(joined)).toBe("revoked");

    await stop(joined);
    const again = await startJoined(dataDir, home, url);
    await until(() => linkState(again) === "revoked", "refused at hello");
    const log = await readFile(join(dataDir, "logs", "daemon.log"), "utf8");
    expect(log).toContain('"event":"join-stopped"');
  });

  it("refuses to store a secret", async () => {
    const primary = await startPrimary();
    const url = `http://127.0.0.1:${String(primary.port)}`;
    const { home, dataDir } = tempHome();
    const joined = await startJoined(dataDir, home, url, { code: await joinCode(primary) });
    await until(() => linkState(joined) === "connected", "connected");

    await expect(joined.secrets.put("acct-1", "sk-test-canary")).rejects.toThrow(/stores no secrets/);
    await expect(joined.secrets.unlock("a passphrase")).rejects.toThrow(/stores no secrets/);
    await expect(
      callMethod(joined.socketPath, "account.add", {
        kind: "api-key",
        id: "acct-1",
        label: "Test",
        provider: "anthropic",
        apiKey: "sk-test-canary",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(callMethod(joined.socketPath, "bot.list", {})).rejects.toMatchObject({ code: "unavailable" });

    const unlock = await run(["unlock"], { env: { MARU_HOME: dataDir }, home, stdinText: "a long passphrase\n" });
    expect(unlock.exitCode).toBe(1);
    expect(unlock.stderr).toContain("stores no secrets");

    const pair = await fetch(`http://127.0.0.1:${String(joined.port)}/pair`, { method: "POST", body: "{}" });
    expect(pair.status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${String(joined.port)}/healthz`)).status).toBe(200);

    expect(await readdir(dataDir)).not.toContain("secrets.enc");
    const files = await Promise.all((await readdir(dataDir)).filter((name) => name.endsWith(".json")).map((name) => readFile(join(dataDir, name), "utf8")));
    expect(files.join("")).not.toContain("sk-test-canary");
  });

  it("keeps a client code and a joined code apart", async () => {
    const primary = await startPrimary();
    const url = `http://127.0.0.1:${String(primary.port)}`;
    const { home, dataDir } = tempHome();
    const code = await joinCode(primary, "client");

    await expect(startJoined(dataDir, home, url, { code })).rejects.toThrow(/issued for a client device/);
    expect(await readdir(dataDir)).not.toContain("join.json");
    const reused = await fetch(`${url}/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, publicKey: newDeviceKey().publicKey, name: "test-box", kind: "client" }),
    });
    expect(reused.status).toBe(200);

    await expect(startJoined(dataDir, home, url, { code: "ABCDE-23456" })).rejects.toThrow(/unknown, used, or expired/);
    expect(await readdir(dataDir)).not.toContain("join.json");
  });

  it("keeps a primary's data directory and a joined one apart", async () => {
    const primary = await startPrimary();
    const url = `http://127.0.0.1:${String(primary.port)}`;
    await expect(startJoined(primary.dataDir, tempHome().home, url, { code: await joinCode(primary) })).rejects.toThrow(/belongs to a primary/);

    const { home, dataDir } = tempHome();
    await expect(startJoined(dataDir, home, url)).rejects.toThrow(/has not joined a primary/);
    const joined = await startJoined(dataDir, home, url, { code: await joinCode(primary) });
    await stop(joined);

    await expect(startJoined(dataDir, home, url, { code: await joinCode(primary) })).rejects.toThrow(/already joined/);
    await expect(startJoined(dataDir, home, "http://127.0.0.1:1")).rejects.toThrow(/join another primary/);
    await expect(startDaemon({ dataDir, home, port: 0, platform: "linux", env: {}, stderr: quiet })).rejects.toThrow(/run maru serve --join/);
    await expect(startJoined(dataDir, home, "http://127.0.0.1:1/path")).rejects.toThrow(/no path/);
  });
});

describe("maru serve --join arguments", () => {
  it("needs --join for --code", async () => {
    const scratch = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "maru-args-"));
    try {
      const result = await run(["serve", "--code", "ABCDE-23456"], { env: { MARU_HOME: join(scratch, "maru") }, home: scratch });
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain("--code needs --join");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
