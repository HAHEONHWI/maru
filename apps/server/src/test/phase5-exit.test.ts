import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { beginTurnToken, endTurnToken, TURN_TOKEN_ENV } from "../approvals/token.js";
import { callMethod } from "../cli/client.js";
import { openDatabase } from "../db/database.js";
import { dataPaths } from "../daemon/paths.js";
import { readWorkerEvents } from "../join/worker-events.js";
import { readWorker } from "../workers/workers.js";
import { tmuxWindows, until } from "../workers/tmux-world.test-util.js";
import type { Phase5World } from "./phase5-world.test-util.js";
import { bootPhase5World, closePhase5Worlds, WORK_FOLDER } from "./phase5-world.test-util.js";

const turns: string[] = [];

afterEach(async () => {
  for (const turnId of turns.splice(0)) endTurnToken(turnId);
  await closePhase5Worlds();
});

const startParams = (id: string, device?: string) => ({
  id,
  title: "Far",
  kind: "local-agent" as const,
  prompt: "Say hello",
  bot: "bot-1",
  engine: "claude",
  folder: WORK_FOLDER,
  ...(device === undefined ? {} : { device }),
});

function quitWindow(env: NodeJS.ProcessEnv, tmux: string): void {
  const [session = "", window = ""] = tmux.split(":");
  execFileSync("tmux", ["-u", "send-keys", "-t", `=${session}:=${window}`, "quit", "Enter"], { env, timeout: 5_000, stdio: "ignore" });
}

function outboxSize(dataDir: string): number {
  const db = openDatabase(dataPaths(dataDir).databasePath);
  try {
    return readWorkerEvents(db, null, 50).length;
  } finally {
    db.close();
  }
}

function botEnv(world: Phase5World, botId: string, conversationId: string): NodeJS.ProcessEnv {
  const turnId = randomUUID();
  turns.push(turnId);
  const token = beginTurnToken({ turnId, botId, conversationId });
  return { MARU_HOME: world.tmux.dataDir, [TURN_TOKEN_ENV]: token };
}

async function conversationOf(world: Phase5World, botId: string): Promise<string> {
  const listed = await callMethod(world.socketPath, "bot.list", {});
  const conversation = listed.conversations.find((item) => item.bot === botId)?.id;
  if (conversation === undefined) throw new Error(`missing conversation for ${botId}`);
  return conversation;
}

function approvalRows(world: Phase5World, tool: string): readonly Record<string, unknown>[] {
  return world.tmux.services.db.prepare("SELECT id, status FROM approvals WHERE tool = ? ORDER BY rowid").all(tool);
}

async function pendingApproval(world: Phase5World, tool: string): Promise<string> {
  const { approvals } = await until(
    () => callMethod(world.socketPath, "approval.list", {}),
    (listed) => listed.approvals.some((item) => item.tool === tool && item.state === "pending"),
    `a pending approval for ${tool}`,
  );
  const found = approvals.find((item) => item.tool === tool && item.state === "pending");
  if (found === undefined) throw new Error(`no pending approval for ${tool}`);
  return found.id;
}

async function decide(world: Phase5World, id: string, decision: "allow-once" | "deny"): Promise<void> {
  const resolved = await callMethod(world.socketPath, "approval.resolve", { id, decision, key: randomUUID() });
  expect(resolved.id).toBe(id);
}

async function deviceIds(world: Phase5World): Promise<readonly string[]> {
  const { devices } = await callMethod(world.socketPath, "device.list", {});
  return devices.map((device) => device.id).sort();
}

async function agentOn(world: Phase5World, device: string) {
  const { agents } = await callMethod(world.socketPath, "agent.list", {});
  return agents.find((agent) => agent.device === device && agent.name === "claude");
}

describe("phase 5 exit: three daemons and a dummy CLI", () => {
  it("places a job on the joined device with the most free memory and says so", async () => {
    const world = await bootPhase5World();
    expect(world.alpha.device).not.toBe(world.beta.device);
    expect(world.alpha.device).not.toBe(world.primary);

    const started = await callMethod(world.socketPath, "worker.start", startParams("wrk-auto"));
    expect(started).toMatchObject({ status: "running", device: world.alpha.device, placement: "most free memory" });
    const tmux = started.tmux ?? "";
    expect(tmux).not.toBe("");

    await until(() => tmuxWindows(world.alpha.runEnv), (list) => list.includes(tmux), "the window on alpha");
    expect(tmuxWindows(world.tmux.runEnv)).not.toContain(tmux);
    expect(tmuxWindows(world.beta.runEnv)).not.toContain(tmux);

    expect(readWorker(world.tmux.services.db, "wrk-auto")).toMatchObject({
      status: "running",
      device: world.alpha.device,
      tmux,
    });
  }, 60_000);

  it("keeps a pinned job on an offline device with the reason and the choices", async () => {
    const world = await bootPhase5World();
    await world.stopJoined("beta");

    const listed = await until(
      async () => (await callMethod(world.socketPath, "device.list", {})).devices,
      (devices) => devices.find((device) => device.id === world.beta.device)?.state === "offline",
      "the primary to list beta as offline",
    );
    expect(listed.find((device) => device.id === world.alpha.device)?.state).toBe("online");

    const worker = await callMethod(world.socketPath, "worker.start", startParams("wrk-pinned", world.beta.device));
    const reason = `pinned for this job, but the device ${world.beta.label} is offline`;
    expect(worker).toMatchObject({
      status: "needs-input",
      device: world.beta.device,
      tmux: null,
      capabilities: [],
      placement: reason,
    });
    expect(worker.progress).toBe(`${reason}. the device ${world.beta.label} is offline; choose another device`);

    expect(tmuxWindows(world.alpha.runEnv)).toEqual([]);
    expect(tmuxWindows(world.beta.runEnv)).toEqual([]);
    expect(tmuxWindows(world.tmux.runEnv)).toEqual([]);
    expect(readWorker(world.tmux.services.db, "wrk-pinned")).toMatchObject({ status: "needs-input", device: world.beta.device });
  }, 60_000);

  it("catches up after a network cut and reconnect", async () => {
    const world = await bootPhase5World();
    const started = await callMethod(world.socketPath, "worker.start", startParams("wrk-cut"));
    expect(started).toMatchObject({ status: "running", device: world.alpha.device });
    const tmux = started.tmux ?? "";
    await until(() => tmuxWindows(world.alpha.runEnv), (list) => list.includes(tmux), "the window on alpha");

    await world.stopJoined("alpha");
    expect(readWorker(world.tmux.services.db, "wrk-cut")?.status).toBe("running");

    quitWindow(world.alpha.runEnv, tmux);
    await until(() => tmuxWindows(world.alpha.runEnv), (list) => !list.includes(tmux), "the run window to close");
    expect(readWorker(world.tmux.services.db, "wrk-cut")?.status).toBe("running");

    await world.startJoined("alpha");
    const settled = await until(
      () => readWorker(world.tmux.services.db, "wrk-cut"),
      (worker) => worker?.status === "done",
      "the primary to catch up after the reconnect",
    );
    expect(settled).toMatchObject({ status: "done", tmux, capabilities: ["rerun"] });
    await until(() => outboxSize(world.alpha.dataDir), (count) => count === 0, "the device outbox to empty");

    const { devices } = await callMethod(world.socketPath, "device.list", {});
    expect(devices.find((device) => device.id === world.beta.device)?.state).toBe("online");
  }, 90_000);

  it("makes the orchestrator wait for approval on device and agent commands", async () => {
    const world = await bootPhase5World();
    await callMethod(world.socketPath, "bot.create", { id: "bot-orch", name: "Orch" });
    await callMethod(world.socketPath, "bot.create", { id: "bot-other", name: "Other" });
    world.tmux.services.db.prepare("UPDATE bots SET orchestrator = 1 WHERE id = ?").run("bot-orch");
    const orchestrator = botEnv(world, "bot-orch", await conversationOf(world, "bot-orch"));
    const other = botEnv(world, "bot-other", await conversationOf(world, "bot-other"));
    const devicesBefore = await deviceIds(world);

    const denied = callMethod(
      world.socketPath,
      "device.add",
      { kind: "joined", name: "Gamma", key: randomUUID() },
      undefined,
      orchestrator,
    );
    const deniedFailure = expect(denied).rejects.toMatchObject({ code: "forbidden", message: "the approval was denied" });
    await decide(world, await pendingApproval(world, "device.add"), "deny");
    await deniedFailure;
    expect(await deviceIds(world)).toEqual(devicesBefore);
    expect(approvalRows(world, "device.add").map((row) => row["status"])).toEqual(["deny"]);

    const adding = callMethod(
      world.socketPath,
      "device.add",
      { kind: "joined", name: "Gamma", key: randomUUID() },
      undefined,
      orchestrator,
    );
    const addApproval = await pendingApproval(world, "device.add");
    expect(await deviceIds(world)).toEqual(devicesBefore);
    await decide(world, addApproval, "allow-once");
    const added = await adding;
    if (added.kind === "ssh") throw new Error("expected a pairing code");
    expect(added.code).not.toBe("");
    expect(approvalRows(world, "device.add").map((row) => row["status"])).toEqual(["deny", "allow-once"]);

    await callMethod(world.socketPath, "agent.disconnect", { device: world.alpha.device, name: "claude", key: randomUUID() });
    expect((await agentOn(world, world.alpha.device))?.connected).toBe(false);

    const refused = await callMethod(
      world.socketPath,
      "agent.connect",
      { device: world.alpha.device, name: "claude", key: randomUUID() },
      undefined,
      other,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: "forbidden" });
    expect(approvalRows(world, "agent.connect")).toEqual([]);

    const refusing = callMethod(
      world.socketPath,
      "agent.connect",
      { device: world.alpha.device, name: "claude", key: randomUUID() },
      undefined,
      orchestrator,
    );
    const refusingFailure = expect(refusing).rejects.toMatchObject({ code: "forbidden", message: "the approval was denied" });
    await decide(world, await pendingApproval(world, "agent.connect"), "deny");
    await refusingFailure;
    expect((await agentOn(world, world.alpha.device))?.connected).toBe(false);

    const connecting = callMethod(
      world.socketPath,
      "agent.connect",
      { device: world.alpha.device, name: "claude", key: randomUUID() },
      undefined,
      orchestrator,
    );
    const connectApproval = await pendingApproval(world, "agent.connect");
    expect((await agentOn(world, world.alpha.device))?.connected).toBe(false);
    await decide(world, connectApproval, "allow-once");
    expect((await connecting).connected).toBe(true);
    expect((await agentOn(world, world.alpha.device))?.connected).toBe(true);
    expect(approvalRows(world, "agent.connect").map((row) => row["status"])).toEqual(["deny", "allow-once"]);
  }, 60_000);
});
