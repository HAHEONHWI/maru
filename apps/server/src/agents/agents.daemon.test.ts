import { writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { DaemonError } from "../daemon/errors.js";
import { eventsAfter } from "../db/database.js";
import { MethodError } from "../protocol/errors.js";
import { bootTmuxWorld, closeTmuxWorlds, tmuxWindows, type TmuxWorld } from "../workers/tmux-world.test-util.js";
import { applyAgentReport } from "./agents.js";

const NOW = "2026-01-02T03:04:05.000Z";
const CODEX_SCRIPT = '#!/bin/sh\ncase "$1" in --version) echo "dummy-codex 0.9.0";; login) exit 1;; esac\n';
const START = { title: "Hello", kind: "local-agent", prompt: "Say hello", bot: "bot-1", engine: "claude" } as const;

afterEach(async () => {
  await closeTmuxWorlds();
});

describe("agents on the daemon", () => {
  it("lists the primary's own CLIs, connected from the first detection", async () => {
    const world = await bootTmuxWorld();
    const socket = world.daemon.socketPath;
    const first = await callMethod(socket, "agent.list", { refresh: true });
    expect(first.agents).toHaveLength(1);
    expect(first.agents).toMatchObject([{ device: world.primary, name: "claude", version: "ready", signedIn: true, connected: true }]);
    expect(agentEvents(world)).toBe(1);

    writeFileSync(join(binOf(world), "codex"), CODEX_SCRIPT, { mode: 0o755 });
    expect((await callMethod(socket, "agent.list", {})).agents).toHaveLength(1);
    const listed = await cli(world, ["agent", "ls", "--refresh"]);
    expect(listed.stdout).toBe(
      `${world.primary}  claude  ready  signed in  connected\n${world.primary}  codex  dummy-codex 0.9.0  signed out  connected\n`,
    );
    expect(agentEvents(world)).toBe(2);
    await callMethod(socket, "agent.list", { refresh: true });
    expect(agentEvents(world)).toBe(2);
    expect((await refusal(() => callMethod(socket, "agent.list", { device: "dev-missing" }))).code).toBe("not_found");
  }, 60_000);

  it("gates worker.start on the agent connected on that device only", async () => {
    const world = await bootTmuxWorld();
    const socket = world.daemon.socketPath;
    await callMethod(socket, "agent.list", { refresh: true });
    world.services.db
      .prepare("INSERT INTO devices (id, name, kind, paired_at) VALUES ('dev-laptop', 'laptop', 'joined', ?)")
      .run(NOW);
    applyAgentReport(world.services.db, "dev-laptop", [{ name: "claude", version: "2.0.0", signedIn: true }], NOW);

    expect((await cli(world, ["agent", "disconnect", world.primary, "claude"])).stdout).toBe(
      `disconnected ${world.primary}  claude  ready  signed in  not connected\n`,
    );
    expect((await cli(world, ["agent", "connect", "dev-laptop", "claude"])).stdout).toBe(
      "connected dev-laptop  claude  2.0.0  signed in  connected\n",
    );
    expect((await cli(world, ["agent", "ls", "--device", world.primary])).stdout).toBe(
      `${world.primary}  claude  ready  signed in  not connected\n`,
    );

    const refused = await callMethod(socket, "worker.start", { ...START, id: "wrk-off" });
    expect(refused).toMatchObject({ status: "needs-input", tmux: null, device: null, capabilities: [], placement: "no device can run this job" });
    expect(refused.progress).toBe(
      "no device can run this job. the device laptop cannot run Workers; the agent claude is not connected on the device primary",
    );
    const named = await callMethod(socket, "worker.start", { ...START, id: "wrk-named", device: world.primary, folder: world.work });
    expect(named).toMatchObject({
      status: "needs-input",
      tmux: null,
      device: world.primary,
      placement: "pinned for this job, but the agent claude is not connected on the device primary",
    });
    expect(named.progress).toBe(
      "pinned for this job, but the agent claude is not connected on the device primary. the device laptop cannot run Workers; the agent claude is not connected on the device primary",
    );
    expect((await refusal(() => callMethod(socket, "worker.rerun", { id: "wrk-off", key: "k-rerun" }))).code).toBe("forbidden");
    expect(tmuxWindows(world.runEnv)).toEqual([]);

    await callMethod(socket, "agent.connect", { device: world.primary, name: "claude", key: "k-on" });
    await callMethod(socket, "agent.connect", { device: world.primary, name: "claude", key: "k-again" });
    const started = await callMethod(socket, "worker.start", { ...START, id: "wrk-on", folder: world.work });
    expect(started).toMatchObject({ status: "running", device: world.primary });
    expect(tmuxWindows(world.runEnv)).toEqual([started.tmux]);
    expect(agentEvents(world)).toBe(5);

    const missing = await cli(world, ["agent", "connect", world.primary, "cursor"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain(`the device ${world.primary} reported no agent cursor`);
    expect((await refusal(() => callMethod(socket, "agent.connect", { device: "dev-missing", name: "claude", key: "k-no" }))).code).toBe("not_found");
  }, 60_000);
});

function agentEvents(world: TmuxWorld): number {
  return eventsAfter(world.services.db, 0).filter((event) => event.type === "agent").length;
}

function binOf(world: TmuxWorld): string {
  const bin = (world.runEnv["PATH"] ?? "").split(delimiter)[0];
  if (bin === undefined || bin === "") throw new Error("no bin directory");
  return bin;
}

function cli(world: TmuxWorld, argv: readonly string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return run(argv, { home: world.home, env: { MARU_HOME: world.dataDir } });
}

async function refusal(attempt: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await attempt();
  } catch (error) {
    if (error instanceof MethodError || error instanceof DaemonError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error("expected a refusal");
}
