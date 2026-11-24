import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Worker } from "@chaeyn/maru-protocol";
import { agentProblem } from "../agents/agents.js";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { bootCopilotWorld, closeCopilotWorlds, until, type CopilotWorld } from "./copilot-world.test-util.js";

const LIVE = ["steer", "stop", "rerun"];

afterEach(async () => {
  await closeCopilotWorlds();
});

async function read(world: CopilotWorld, id: string): Promise<Worker> {
  const { workers } = await callMethod(world.daemon.socketPath, "worker.list", { bot: "bot-1" });
  const worker = workers.find((item) => item.id === id);
  if (worker === undefined) throw new Error(`no worker ${id}`);
  return worker;
}

function settled(world: CopilotWorld, id: string, done: (worker: Worker) => boolean, what: string): Promise<Worker> {
  return until(() => read(world, id), done, what);
}

function mark(world: CopilotWorld, name: string): string | null {
  const path = join(world.marks, name);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

describe("Grok Build Workers over ACP", () => {
  it("starts grok agent stdio from maru worker start --engine grok, steers, and stops", async () => {
    const world = await bootCopilotWorld(true, "hang", "grok");
    const { agents } = await callMethod(world.daemon.socketPath, "agent.list", { device: world.primary, refresh: true });
    expect(agents.find((agent) => agent.name === "grok")).toMatchObject({ version: "1.0.0-test", signedIn: null, connected: true });
    const result = await run(
      ["worker", "start", "--bot", "bot-1", "--title", "Grok Build worker", "--kind", "local-agent", "--prompt", "TOOL please", "--engine", "grok", "--folder", world.work, "--id", "wrk-grok"],
      world.cli,
    );
    expect(result.exitCode).toBe(0);
    const started = await read(world, "wrk-grok");
    expect(started).toMatchObject({ engine: "grok", device: world.primary, folder: world.work, tmux: null, capabilities: LIVE });
    expect(readFileSync(join(world.fakeDir, "argv"), "utf8")).toContain("agent stdio\n");
    expect(mark(world, "cwd")).toBe(world.work);
    expect((await settled(world, "wrk-grok", (worker) => worker.status === "done", "the first turn to end")).capabilities).toEqual(LIVE);

    await callMethod(world.daemon.socketPath, "worker.steer", { id: "wrk-grok", key: "k-steer-1", text: "SLOW" });
    expect((await read(world, "wrk-grok")).status).toBe("running");
    await until(() => mark(world, "prompts"), (value) => value === "2", "the steer to reach the agent");

    await callMethod(world.daemon.socketPath, "worker.stop", { id: "wrk-grok", key: "k-stop-1" });
    const cancelled = await settled(world, "wrk-grok", (worker) => worker.status === "cancelled", "the stop");
    expect(cancelled.capabilities).toEqual(["rerun"]);
    expect(mark(world, "cancel")).toBe("cancel");
  }, 60_000);

  it("fails with the exit code in Grok Build's name, and refuses a missing CLI and other devices", async () => {
    const world = await bootCopilotWorld(true, "hang", "grok");
    await callMethod(world.daemon.socketPath, "worker.start", {
      id: "wrk-die",
      title: "Dies",
      kind: "local-agent",
      prompt: "DIE now",
      bot: "bot-1",
      engine: "grok",
      folder: world.work,
    });
    expect(await settled(world, "wrk-die", (worker) => worker.status === "failed", "the worker to fail")).toMatchObject({
      progress: "Grok Build exited with code 3",
    });
    const { devices } = await callMethod(world.daemon.socketPath, "device.list", {});
    const primary = devices.find((device) => device.id === world.primary);
    if (primary === undefined) throw new Error("no primary");
    expect(agentProblem(world.services.db, { ...primary, kind: "ssh", sshAlias: "test-box", name: "test-box" }, "grok")).toBeNull();
    expect(agentProblem(world.services.db, { ...primary, kind: "joined", name: "test-box" }, "grok")).toBe(
      "Grok Build runs Workers on the primary and ssh devices only, not on the device test-box",
    );

    const missing = await bootCopilotWorld(false, "hang", "grok");
    const absent = await callMethod(missing.daemon.socketPath, "worker.start", {
      id: "wrk-absent",
      title: "Absent",
      kind: "local-agent",
      prompt: "hello",
      bot: "bot-1",
      engine: "grok",
      folder: missing.work,
    });
    expect(absent.status).not.toBe("running");
    expect(absent.progress ?? "").toContain("the agent grok is not installed");
  }, 30_000);
});
