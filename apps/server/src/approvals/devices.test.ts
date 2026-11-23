import { randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { PERMISSION_MODES, type MethodName } from "@chaeyn/maru-protocol";
import { applyAgentReport } from "../agents/agents.js";
import { callMethod } from "../cli/client.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { text } from "../db/rows.js";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "./token.js";
import { systemPath } from "../test/system-path.test-util.js";

const turns: string[] = [];
const running: RunningDaemon[] = [];
const scratch: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const daemon of running.splice(0)) await daemon.close();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
  removeTempHomes();
});

describe("device and agent commands from a bot", () => {
  it.each([...PERMISSION_MODES])("asks for each of the three commands in the %s mode", async (mode) => {
    const fixture = await serve();
    await callMethod(fixture.socketPath, "bot.create", {
      id: "bot-orch",
      name: "Orch",
      permission: mode,
      ...(mode === "full" ? { confirm: "full-access" as const } : {}),
    });
    const conversation = await conversationOf(fixture, "bot-orch");
    setOrchestrator(fixture, "bot-orch");

    const host = `test-box-${mode}`;
    const adding = callMethod(
      fixture.socketPath,
      "device.add",
      { kind: "ssh", name: "Box", host, key: randomUUID() },
      undefined,
      botEnv(fixture, "bot-orch", conversation),
    );
    const addApproval = await waitPending(fixture, "device.add");
    expect(countDevices(fixture, "ssh")).toBe(0);
    await approve(fixture, addApproval);
    const added = await adding;
    if (added.kind !== "ssh") throw new Error("expected an ssh device");
    expect(added.device).toMatchObject({ kind: "ssh", sshAlias: host, revoked: false });
    expect(approvalCount(fixture, "device.add")).toBe(1);

    const revoking = callMethod(
      fixture.socketPath,
      "device.revoke",
      { id: added.device.id, key: randomUUID() },
      undefined,
      botEnv(fixture, "bot-orch", conversation),
    );
    const revokeApproval = await waitPending(fixture, "device.revoke");
    expect(revokedAt(fixture, added.device.id)).toBeNull();
    await approve(fixture, revokeApproval);
    await revoking;
    expect(revokedAt(fixture, added.device.id)).not.toBeNull();
    expect(approvalCount(fixture, "device.revoke")).toBe(1);

    const target = await callMethod(fixture.socketPath, "device.add", {
      kind: "ssh",
      name: "Agent box",
      host: `test-box-agent-${mode}`,
      key: randomUUID(),
    });
    if (target.kind !== "ssh") throw new Error("expected an ssh device");
    reportAgent(fixture, target.device.id, "claude");
    const connecting = callMethod(
      fixture.socketPath,
      "agent.connect",
      { device: target.device.id, name: "claude", key: randomUUID() },
      undefined,
      botEnv(fixture, "bot-orch", conversation),
    );
    const connectApproval = await waitPending(fixture, "agent.connect");
    expect(isConnected(fixture, target.device.id, "claude")).toBe(false);
    await approve(fixture, connectApproval);
    const connected = await connecting;
    expect(connected.connected).toBe(true);
    expect(isConnected(fixture, target.device.id, "claude")).toBe(true);
    expect(approvalCount(fixture, "agent.connect")).toBe(1);
  });

  it("refuses another bot and lets any bot set a pin without an approval", async () => {
    const fixture = await serve();
    await callMethod(fixture.socketPath, "bot.create", { id: "bot-orch", name: "Orch" });
    await callMethod(fixture.socketPath, "bot.create", { id: "bot-other", name: "Other" });
    setOrchestrator(fixture, "bot-orch");
    const conversation = await conversationOf(fixture, "bot-other");
    const env = botEnv(fixture, "bot-other", conversation);
    const device = await callMethod(fixture.socketPath, "device.add", {
      kind: "ssh",
      name: "Box",
      host: "test-box",
      key: randomUUID(),
    });
    if (device.kind !== "ssh") throw new Error("expected an ssh device");
    const id = device.device.id;
    reportAgent(fixture, id, "claude");

    const refused: readonly (readonly [MethodName, Record<string, unknown>])[] = [
      ["device.add", { kind: "ssh", name: "Other box", host: "test-box-other", key: randomUUID() }],
      ["device.revoke", { id, key: randomUUID() }],
      ["agent.connect", { device: id, name: "claude", key: randomUUID() }],
    ];
    for (const [method, params] of refused) {
      await expect(callMethod(fixture.socketPath, method, params, undefined, env)).rejects.toMatchObject({
        code: "forbidden",
      });
    }
    expect(approvalCount(fixture)).toBe(0);
    expect(countDevices(fixture, "ssh")).toBe(1);
    expect(revokedAt(fixture, id)).toBeNull();
    expect(isConnected(fixture, id, "claude")).toBe(false);

    const before = pinEventCount(fixture);
    const pin = await callMethod(
      fixture.socketPath,
      "pin.set",
      { scope: "bot", target: "bot-orch", device: id, key: randomUUID() },
      undefined,
      env,
    );
    expect(pin).toEqual({ scope: "bot", target: "bot-orch", device: id });
    expect(pinEventCount(fixture)).toBe(before + 1);
    expect(approvalCount(fixture)).toBe(0);

    await expect(
      callMethod(fixture.socketPath, "pin.clear", { scope: "bot", target: "bot-orch", key: randomUUID() }, undefined, env),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

type Fixture = RunningDaemon & { readonly home: string };

async function serve(): Promise<Fixture> {
  const { home, dataDir } = tempHome();
  const bin = mkdtempSync(join(tmpdir(), "maru-fake-ssh-"));
  scratch.push(bin);
  const ssh = join(bin, "ssh");
  writeFileSync(ssh, "#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' 'maru-runs 1' 'E\tno-tmux'\nexit 0\n", { mode: 0o755 });
  chmodSync(ssh, 0o755);
  const daemon = await startDaemon({
    dataDir,
    port: 0,
    home,
    platform: "linux",
    stderr: () => undefined,
    runEnv: { PATH: `${bin}${delimiter}${systemPath()}` },
  });
  running.push(daemon);
  return { ...daemon, home };
}

function botEnv(fixture: Fixture, botId: string, conversationId: string): NodeJS.ProcessEnv {
  const turnId = randomUUID();
  turns.push(turnId);
  const token = beginTurnToken({ turnId, botId, conversationId });
  return { MARU_HOME: fixture.dataDir, [TURN_TOKEN_ENV]: token };
}

async function conversationOf(fixture: Fixture, botId: string): Promise<string> {
  const listed = await callMethod(fixture.socketPath, "bot.list", {});
  const conversation = listed.conversations.find((item) => item.bot === botId)?.id;
  if (conversation === undefined) throw new Error(`missing conversation for ${botId}`);
  return conversation;
}

function setOrchestrator(fixture: Fixture, botId: string): void {
  withDatabase(fixture, (db) => {
    db.prepare("UPDATE bots SET orchestrator = 1 WHERE id = ?").run(botId);
  });
}

function reportAgent(fixture: Fixture, device: string, name: string): void {
  withDatabase(fixture, (db) => {
    applyAgentReport(db, device, [{ name, version: "2.0.0", signedIn: true }], new Date().toISOString());
  });
}

async function waitPending(fixture: Fixture, tool: string): Promise<string> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const id = withDatabase(fixture, (db) => {
      const row = db.prepare("SELECT id FROM approvals WHERE status = 'pending' AND tool = ? LIMIT 1").get(tool);
      return row === undefined ? null : text(row, "id");
    });
    if (id !== null) return id;
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
  throw new Error(`no pending approval for ${tool}`);
}

async function approve(fixture: Fixture, id: string): Promise<void> {
  const resolved = await callMethod(fixture.socketPath, "approval.resolve", {
    id,
    decision: "allow-once",
    key: randomUUID(),
  });
  expect(resolved.id).toBe(id);
}

function approvalCount(fixture: Fixture, tool?: string): number {
  return withDatabase(fixture, (db) => {
    const row =
      tool === undefined
        ? db.prepare("SELECT count(*) AS n FROM approvals").get()
        : db.prepare("SELECT count(*) AS n FROM approvals WHERE tool = ?").get(tool);
    return typeof row?.n === "number" ? row.n : 0;
  });
}

function countDevices(fixture: Fixture, kind: string): number {
  return withDatabase(fixture, (db) => {
    const row = db.prepare("SELECT count(*) AS n FROM devices WHERE kind = ?").get(kind);
    return typeof row?.n === "number" ? row.n : 0;
  });
}

function revokedAt(fixture: Fixture, id: string): string | null {
  return withDatabase(fixture, (db) => {
    const row = db.prepare("SELECT revoked_at FROM devices WHERE id = ?").get(id);
    if (row === undefined) throw new Error(`no device ${id}`);
    const value = row["revoked_at"];
    return typeof value === "string" ? value : null;
  });
}

function isConnected(fixture: Fixture, device: string, name: string): boolean {
  return withDatabase(fixture, (db) => {
    const row = db.prepare("SELECT connected FROM agents WHERE device_id = ? AND name = ?").get(device, name);
    return row?.connected === 1;
  });
}

function pinEventCount(fixture: Fixture): number {
  return withDatabase(fixture, (db) => {
    const row = db.prepare("SELECT count(*) AS n FROM events WHERE type = 'pin'").get();
    return typeof row?.n === "number" ? row.n : 0;
  });
}

function withDatabase<T>(fixture: Fixture, run: (db: DatabaseSync) => T): T {
  const db = openDatabase(join(fixture.dataDir, DATABASE_FILENAME));
  try {
    return run(db);
  } finally {
    db.close();
  }
}
