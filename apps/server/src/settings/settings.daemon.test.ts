import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "../approvals/token.js";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import { readResolvedMode } from "../permissions/mode.js";
import { newKey, pairOver, TestClient } from "../protocol/test-client.test-util.js";

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];
const turns: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  for (const client of clients.splice(0)) client.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("settings across clients", () => {
  it("shows one client's default on a second, and the CLI covers settings, bots, profile, and a conversation", async () => {
    const daemon = await serve();
    const first = await connect(daemon);
    const second = await connect(daemon);
    const pending = second.waitFor((event) => event.event === "settings");
    const updated = await first.call("settings.update", { key: "k-settings", permission: "read-only" });
    expect(updated.ok).toBe(true);
    const event = await pending;
    expect(event).toMatchObject({ event: "settings", data: { permission: "read-only" } });
    const seen = await second.call("settings.get", {});
    expect(seen.ok).toBe(true);
    if (!seen.ok) return;
    expect(seen.result).toMatchObject({ permission: "read-only", effort: null, device: null, folder: null });
    const before = second.events.filter((item) => item.event === "settings").length;
    const replay = await first.call("settings.update", { key: "k-settings", permission: "workspace" });
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.result).toMatchObject({ permission: "read-only" });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(second.events.filter((item) => item.event === "settings")).toHaveLength(before);

    const env = { MARU_HOME: daemon.dataDir };
    const got = await run(["settings", "get"], { env, home: daemon.home });
    expect(got.exitCode).toBe(0);
    expect(got.stdout).toContain("permission: read-only");
    const workspace = await run(["settings", "set", "--permission", "workspace"], { env, home: daemon.home });
    expect(workspace.exitCode).toBe(0);
    expect(workspace.stdout).toContain("permission: workspace");
    const added = await run(["bot", "add", "bot-1", "Ada", "--emoji", "tea"], { env, home: daemon.home });
    expect(added.exitCode).toBe(0);
    const colored = await run(["bot", "set", "bot-1", "--color", "#112233"], { env, home: daemon.home });
    expect(colored.exitCode).toBe(0);
    const listed = await callMethod(daemon.socketPath, "bot.list", {});
    expect(listed.bots[0]?.appearance).toEqual({ emoji: "tea", color: "#112233" });
    expect(listed.bots[0]?.permission).toBe(null);
    const conversation = listed.conversations[0]?.id;
    if (conversation === undefined) throw new Error("no conversation");
    const db = openDatabase(join(daemon.dataDir, DATABASE_FILENAME));
    try {
      expect(readResolvedMode(db, conversation)).toBe("workspace");
    } finally {
      db.close();
    }
    const own = await run(["bot", "set", "bot-1", "--permission", "read-only"], { env, home: daemon.home });
    expect(own.exitCode).toBe(0);
    const again = openDatabase(join(daemon.dataDir, DATABASE_FILENAME));
    try {
      expect(readResolvedMode(again, conversation)).toBe("read-only");
    } finally {
      again.close();
    }

    const refused = await run(["settings", "set", "--permission", "full"], { env, home: daemon.home });
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatch(/Full access/);
    const kept = await callMethod(daemon.socketPath, "settings.get", {});
    expect(kept.permission).toBe("workspace");
    const confirmed = await run(["settings", "set", "--permission", "full", "--confirm", "full-access"], {
      env,
      home: daemon.home,
    });
    expect(confirmed.exitCode).toBe(0);
    expect(confirmed.stdout).toContain("permission: full");

    const wrote = await run(["profile", "write", "--text", "Likes tea."], { env, home: daemon.home });
    expect(wrote.exitCode).toBe(0);
    const profile = await run(["profile", "read"], { env, home: daemon.home });
    expect(profile.stdout).toContain("Likes tea.");
    const page = await run(["conversation", "read", conversation], { env, home: daemon.home });
    expect(page.stdout).toBe("no messages\n");
    const settings = await run(["conversation", "settings", conversation, "--permission", "workspace"], {
      env,
      home: daemon.home,
    });
    expect(settings.exitCode).toBe(0);
    expect(settings.stdout).toContain("permission: workspace");
    const marked = await run(["conversation", "mark-read", conversation, "4"], { env, home: daemon.home });
    expect(marked.stdout).toContain("read 4");
    const skills = await run(["skill", "ls"], { env, home: daemon.home });
    expect(skills.exitCode).toBe(0);
    expect(skills.stdout).toContain("maru");
    const approvals = await run(["approval", "ls"], { env, home: daemon.home });
    expect(approvals.stdout).toBe("no approvals\n");
  });

  it("lets the orchestrator change a default after approval, and refuses every other bot", async () => {
    const daemon = await serve();
    await callMethod(daemon.socketPath, "bot.create", { id: "bot-orch", name: "Orch" });
    const listed = await callMethod(daemon.socketPath, "bot.list", {});
    const conversation = listed.conversations.find((item) => item.bot === "bot-orch")?.id;
    if (conversation === undefined) throw new Error("no conversation");
    const turnId = randomUUID();
    turns.push(turnId);
    const token = beginTurnToken({ turnId, botId: "bot-orch", conversationId: conversation });
    const env = { MARU_HOME: daemon.dataDir, [TURN_TOKEN_ENV]: token };
    const refused = await run(["settings", "set", "--permission", "read-only"], { env, home: daemon.home });
    expect(refused.exitCode).not.toBe(0);
    expect(pendingCount(daemon)).toBe(0);
    expect((await callMethod(daemon.socketPath, "settings.get", {})).permission).toBe("guarded");

    setOrchestrator(daemon);
    const client = await connect(daemon);
    const pending = run(["settings", "set", "--permission", "read-only"], { env, home: daemon.home });
    const asked = await client.waitFor((event) => event.event === "approval" && event.data.state === "pending");
    if (asked.event !== "approval") throw new Error("missing approval");
    const resolved = await client.call("approval.resolve", {
      id: asked.data.id,
      decision: "allow-once",
      key: "key-allow",
    });
    expect(resolved.ok).toBe(true);
    const finished = await pending;
    expect(finished.exitCode).toBe(0);
    expect((await callMethod(daemon.socketPath, "settings.get", {})).permission).toBe("read-only");
  });
});

type DaemonFixture = RunningDaemon & { readonly home: string };

async function serve(): Promise<DaemonFixture> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({ dataDir, port: 0, home, platform: "linux", stderr: () => undefined });
  running.push(daemon);
  return { ...daemon, home };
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
    const count = row?.n;
    return typeof count === "number" ? count : 0;
  } finally {
    db.close();
  }
}

async function connect(fixture: DaemonFixture): Promise<TestClient> {
  const key = newKey();
  const paired = await callMethod(fixture.socketPath, "device.add", {
    name: `Box ${randomUUID().slice(0, 8)}`,
    kind: "client",
    key: randomUUID(),
  });
  if (paired.kind === "ssh") throw new Error("expected a pairing code");
  const response = await pairOver(fixture.port, paired.code, key);
  expect(response.status).toBe(200);
  const body = (await response.json()) as { device: string };
  const client = await TestClient.connect(fixture.port);
  clients.push(client);
  const hello = await client.hello(body.device, key, null);
  expect(hello.ok).toBe(true);
  return client;
}
