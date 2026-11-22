import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { openDatabase } from "../db/database.js";
import { dataPaths } from "../daemon/paths.js";
import { readWorkerEvents } from "../join/worker-events.js";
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
});
