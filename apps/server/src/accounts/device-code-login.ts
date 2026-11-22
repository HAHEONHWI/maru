import { ptyEnv, type SpawnPty } from "@chaeyn/maru-runner";
import { detectEngine, engineRunner, readSignIn, type WorkerEngine } from "../engines/worker.js";
import { MethodError } from "../protocol/errors.js";
import {
  cleanOutput,
  closeSignIn,
  lastOutputLine,
  openSignIn,
  pendingSignIn,
  releaseSignIn,
  signInKey,
  waitForSignIn,
  type LoginStarter,
  type SignInOutcome,
  type SignInSession,
  type StopReason,
} from "./sign-in.js";

export const DEVICE_CODE_TIMEOUT_MS = 30_000;
export const DEVICE_WAIT_MS = 25_000;

const PTY_COLUMNS = 200;
const PTY_ROWS = 40;
const DEVICE_URL = /https:\/\/[^\s"'<>]+?(?=[.,;:)]?\s)/;
const USER_CODE = /(?<![A-Za-z0-9-])[A-Z0-9]{4,12}(?:-[A-Z0-9]{4,12})+(?=[.,;:)]?\s)/;

export const STOPPED_TEXT: Readonly<Record<StopReason, string>> = {
  timeout: "the sign-in timed out; start again",
  cancel: "the sign-in was cancelled",
  replaced: "a newer sign-in replaced this one",
};

export interface DeviceCodeRecipe {
  readonly engine: WorkerEngine;
  readonly args: readonly string[];
}

export interface DeviceCodeHost {
  readonly runEnv: NodeJS.ProcessEnv;
  readonly loadPty: () => Promise<SpawnPty>;
}

export type DeviceWaitOutcome = SignInOutcome | { readonly outcome: "pending" };

export function deviceCodeIn(output: string): { readonly url: string; readonly userCode: string } | null {
  const text = cleanOutput(output);
  const url = DEVICE_URL.exec(text)?.[0];
  if (url === undefined) return null;
  const userCode = USER_CODE.exec(text.replace(DEVICE_URL, " "))?.[0];
  if (userCode === undefined) return null;
  return { url, userCode };
}

export function signInFailed(error: string): SignInOutcome {
  return { outcome: "failed", error };
}

export async function requireInstalled(engine: WorkerEngine, runEnv: NodeJS.ProcessEnv): Promise<void> {
  const found = await detectEngine(engine, engineRunner(runEnv));
  if (!found.installed) throw new MethodError("unavailable", `${engine.label} is not installed on this device`);
}

export async function confirmSignedIn(engine: WorkerEngine, runEnv: NodeJS.ProcessEnv): Promise<SignInOutcome> {
  const args = engine.signInArgs;
  if (args === null) return { outcome: "ok" };
  const state = await readSignIn(engine, engineRunner(runEnv));
  if (state === "signed-in") return { outcome: "ok" };
  return signInFailed(`${engine.label} finished the sign-in but ${[engine.bin, ...args].join(" ")} does not report a sign-in`);
}

export async function startDeviceCodeLogin(
  host: DeviceCodeHost,
  recipe: DeviceCodeRecipe,
  deviceId: string,
): Promise<{ readonly url: string; readonly userCode: string }> {
  const label = recipe.engine.label;
  await requireInstalled(recipe.engine, host.runEnv);
  const spawnPty = await loadSpawnPty(host, label);
  let session: SignInSession;
  try {
    session = openSignIn(recipeKey(recipe, deviceId), ptyStarter(spawnPty, recipe, ptyEnv(host.runEnv)));
  } catch {
    throw new MethodError("unavailable", `${label} sign-in did not start`);
  }
  await waitForSignIn(session, () => session.exited || deviceCodeIn(session.output) !== null, DEVICE_CODE_TIMEOUT_MS);
  const found = deviceCodeIn(session.output);
  if (found !== null && !session.exited && session.stopped === null) return found;
  releaseSignIn(session);
  const detail = lastOutputLine(session.output);
  throw new MethodError("unavailable", detail.length > 0 ? `${label} sign-in did not start: ${detail}` : `${label} sign-in did not start`);
}

export async function waitDeviceCodeLogin(
  runEnv: NodeJS.ProcessEnv,
  recipe: DeviceCodeRecipe,
  deviceId: string,
  waitMs = DEVICE_WAIT_MS,
): Promise<DeviceWaitOutcome> {
  const label = recipe.engine.label;
  const session = pendingSignIn(recipeKey(recipe, deviceId));
  if (session === undefined) return signInFailed(`no ${label} sign-in is open for this device; start again`);
  await waitForSignIn(session, () => session.exited || session.stopped !== null, waitMs);
  if (session.stopped !== null) return signInFailed(STOPPED_TEXT[session.stopped]);
  if (!session.exited) return { outcome: "pending" };
  releaseSignIn(session);
  if (session.exitCode !== 0) {
    const detail = lastOutputLine(session.output);
    return signInFailed(detail.length > 0 ? detail : `the ${label} sign-in failed`);
  }
  return confirmSignedIn(recipe.engine, runEnv);
}

export function cancelDeviceCodeLogin(recipe: DeviceCodeRecipe, deviceId: string): void {
  closeSignIn(recipeKey(recipe, deviceId));
}

export function recipeKey(recipe: DeviceCodeRecipe, deviceId: string): string {
  return signInKey(recipe.engine.name, deviceId);
}

function ptyStarter(spawnPty: SpawnPty, recipe: DeviceCodeRecipe, env: Record<string, string>): LoginStarter {
  return (sink) => {
    const pty = spawnPty(recipe.engine.bin, [...recipe.args], { name: "xterm-256color", cols: PTY_COLUMNS, rows: PTY_ROWS, env });
    pty.onData((text) => {
      sink.output(text);
    });
    pty.onExit((event) => {
      sink.exit(event.exitCode, false);
    });
    return {
      write: (data) => {
        pty.write(data);
      },
      kill: () => {
        pty.kill();
      },
    };
  };
}

async function loadSpawnPty(host: DeviceCodeHost, label: string): Promise<SpawnPty> {
  try {
    return await host.loadPty();
  } catch {
    throw new MethodError("unavailable", `a terminal cannot start on this device, so the ${label} sign-in cannot run`);
  }
}
