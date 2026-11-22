import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { readWorker } from "../workers/workers.js";
import { tmuxWindows, until } from "../workers/tmux-world.test-util.js";
import { bootPhase5World, closePhase5Worlds, WORK_FOLDER } from "./phase5-world.test-util.js";

afterEach(async () => {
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
});
