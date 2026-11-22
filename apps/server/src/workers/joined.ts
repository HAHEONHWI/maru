import type { DatabaseSync } from "node:sqlite";
import type { Device, Worker } from "@chaeyn/maru-protocol";
import type { LaunchEngine } from "@chaeyn/maru-runner";
import { readDevice } from "../devices/devices.js";
import { deviceAsks } from "../join/ask.js";
import { MethodError } from "../protocol/errors.js";
import { requireRunnable, type Runnable } from "../runs/runs.js";

export type JoinedDevice = Extract<Device, { kind: "joined" }>;
export type WorkerDevice = Runnable | JoinedDevice;

export type JoinedStart =
  | { readonly state: "running"; readonly tmux: string }
  | { readonly state: "failed"; readonly problem: string }
  | { readonly state: "offline"; readonly problem: string };

export interface JoinedLaunch {
  readonly worker: string;
  readonly engine: LaunchEngine;
  readonly folder: string;
  readonly prompt: string;
}

const NO_ANSWER = "the device started no terminal";

export function requireWorkerDevice(db: DatabaseSync, deviceId: string): WorkerDevice {
  const device = readDevice(db, deviceId);
  if (device?.kind !== "joined") return requireRunnable(db, deviceId);
  if (device.revoked) throw new MethodError("forbidden", "the device is revoked");
  return device;
}

export function joinedDeviceOf(db: DatabaseSync, worker: Pick<Worker, "device">): JoinedDevice | null {
  if (worker.device === null) return null;
  const device = readDevice(db, worker.device);
  return device?.kind === "joined" ? device : null;
}

export function joinedWorkerEnv(): Readonly<Record<string, string>> {
  return {};
}

export async function startOnJoined(db: DatabaseSync, device: JoinedDevice, request: JoinedLaunch): Promise<JoinedStart> {
  try {
    const answer = await deviceAsks(db).ask(device.id, "worker.start", { ...request, env: { ...joinedWorkerEnv() } });
    if (answer.tmux !== null) return { state: "running", tmux: answer.tmux };
    return { state: "failed", problem: answer.problem ?? NO_ANSWER };
  } catch (error) {
    if (error instanceof MethodError && error.code === "unavailable") {
      return { state: "offline", problem: `the device ${device.name} is offline` };
    }
    throw error;
  }
}

export async function steerOnJoined(db: DatabaseSync, device: JoinedDevice, tmux: string, text: string): Promise<void> {
  await deviceAsks(db).ask(device.id, "worker.steer", { tmux, text });
}

export async function stopOnJoined(db: DatabaseSync, device: JoinedDevice, tmux: string): Promise<void> {
  await deviceAsks(db).ask(device.id, "worker.stop", { tmux });
}
