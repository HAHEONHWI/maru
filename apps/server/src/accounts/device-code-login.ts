import { ptyEnv, type SpawnPty } from "@chaeyn/maru-runner";
import { engineRunner, readSignIn, type WorkerEngine } from "../engines/worker.js";
import { MethodError } from "../protocol/errors.js";
import {
  cleanOutput,
  closeSignIn,
  lastOutputLine,
  openSignIn,
  releaseSignIn,
  requireEngineCommand,
  signInKey,
  waitForSignIn,
  type LoginStarter,
  type SignInOutcome,
  type SignInProgress,
  type SignInSession,
  SIGN_IN_SESSION_MS,
  SILENT_PROGRESS,
  STOPPED_TEXT,
} from "./sign-in.js";

export const DEVICE_CODE_TIMEOUT_MS = 30_000;
export const DEVICE_WAIT_MS = 25_000;

const PTY_COLUMNS = 200;
const PTY_ROWS = 40;
const DEVICE_URL = /https:\/\/[^\s"'<>]+?(?=[.,;:)]?\s)/;
const USER_CODE = /(?<![A-Za-z0-9-])[A-Z0-9]{4,12}(?:-[A-Z0-9]{4,12})+(?=[.,;:)]?\s)/;
const URL_USER_CODE = /[?&]user_code=([A-Za-z0-9]{4,12}(?:-[A-Za-z0-9]{4,12})+)(?![A-Za-z0-9-])/;

export interface DeviceCodeRecipe {
  readonly engine: WorkerEngine;
  readonly args: readonly string[];
}

export interface DeviceCodeHost {
  readonly runEnv: NodeJS.ProcessEnv;
  readonly loadPty: () => Promise<SpawnPty>;
  readonly progress?: SignInProgress;
  readonly signedIn?: () => Promise<void>;
}

export type DeviceWaitOutcome = SignInOutcome | { readonly outcome: "pending" };

export interface DeviceCodeStart {
  readonly url: string;
  readonly userCode: string;
  readonly signIn: string;
}

const settling = new Map<string, Promise<SignInOutcome>>();

export function deviceCodeIn(output: string): { readonly url: string; readonly userCode: string } | null {
  const text = cleanOutput(output);
  const url = DEVICE_URL.exec(text)?.[0];
  if (url === undefined) return null;
  const userCode = USER_CODE.exec(text.replace(DEVICE_URL, " "))?.[0] ?? URL_USER_CODE.exec(url)?.[1];
  if (userCode === undefined) return null;
  return { url, userCode };
}

export function signInFailed(error: string): SignInOutcome {
  return { outcome: "failed", error };
}

export function failedWith(progress: SignInProgress, error: string): SignInOutcome {
  progress.emit("failed", { reason: error });
  return signInFailed(error);
}

export async function confirmSignedIn(
  engine: WorkerEngine,
  runEnv: NodeJS.ProcessEnv,
  progress: SignInProgress = SILENT_PROGRESS,
  signedIn?: () => Promise<void>,
): Promise<SignInOutcome> {
  progress.emit("verifying");
  const args = engine.signInArgs;
  if (args !== null && (await readSignIn(engine, engineRunner(runEnv))) !== "signed-in") {
    return failedWith(progress, `${engine.label} finished the sign-in but ${[engine.bin, ...args].join(" ")} does not report a sign-in`);
  }
  await signedIn?.().catch(() => undefined);
  progress.emit("done");
  return { outcome: "ok" };
}

export async function startDeviceCodeLogin(host: DeviceCodeHost, recipe: DeviceCodeRecipe, deviceId: string): Promise<DeviceCodeStart> {
  const progress = host.progress ?? SILENT_PROGRESS;
  progress.emit("preparing");
  try {
    return await openDeviceLogin(host, recipe, deviceId, progress);
  } catch (error) {
    progress.emit("failed", { reason: error instanceof Error ? error.message : `${recipe.engine.label} sign-in did not start` });
    throw error;
  }
}

async function openDeviceLogin(
  host: DeviceCodeHost,
  recipe: DeviceCodeRecipe,
  deviceId: string,
  progress: SignInProgress,
): Promise<DeviceCodeStart> {
  const label = recipe.engine.label;
  const command = await requireEngineCommand(recipe.engine, host.runEnv);
  const spawnPty = await loadSpawnPty(host, label);
  let session: SignInSession;
  try {
    session = openSignIn(recipeKey(recipe, deviceId), ptyStarter(spawnPty, command.path, recipe.args, ptyEnv(command.env)), progress);
  } catch {
    throw new MethodError("unavailable", `${label} sign-in did not start`);
  }
  await waitForSignIn(session, () => session.exited || deviceCodeIn(session.output) !== null, DEVICE_CODE_TIMEOUT_MS);
  const found = deviceCodeIn(session.output);
  if (found !== null && !session.exited && session.stopped === null) {
    progress.emit("waiting-for-browser", found);
    settling.set(session.key, settleDeviceLogin(host, recipe, session));
    return { ...found, signIn: progress.id };
  }
  releaseSignIn(session);
  const detail = lastOutputLine(session.output);
  throw new MethodError("unavailable", detail.length > 0 ? `${label} sign-in did not start: ${detail}` : `${label} sign-in did not start`);
}

async function settleDeviceLogin(host: DeviceCodeHost, recipe: DeviceCodeRecipe, session: SignInSession): Promise<SignInOutcome> {
  await waitForSignIn(session, () => session.exited || session.stopped !== null, SIGN_IN_SESSION_MS);
  if (session.stopped !== null) return signInFailed(STOPPED_TEXT[session.stopped]);
  if (!session.exited) {
    releaseSignIn(session, "timeout");
    return signInFailed(STOPPED_TEXT.timeout);
  }
  releaseSignIn(session);
  if (session.exitCode !== 0) {
    const detail = lastOutputLine(session.output);
    return failedWith(session.progress, detail.length > 0 ? detail : `the ${recipe.engine.label} sign-in failed`);
  }
  return confirmSignedIn(recipe.engine, host.runEnv, session.progress, host.signedIn);
}

export async function waitDeviceCodeLogin(recipe: DeviceCodeRecipe, deviceId: string, waitMs = DEVICE_WAIT_MS): Promise<DeviceWaitOutcome> {
  const key = recipeKey(recipe, deviceId);
  const outcome = settling.get(key);
  if (outcome === undefined) return signInFailed(`no ${recipe.engine.label} sign-in is open for this device; start again`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Promise<{ readonly outcome: "pending" }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ outcome: "pending" });
    }, waitMs);
  });
  const result = await Promise.race([outcome, pending]);
  clearTimeout(timer);
  if (result.outcome === "pending") return result;
  if (settling.get(key) === outcome) settling.delete(key);
  return result;
}

export function cancelDeviceCodeLogin(recipe: DeviceCodeRecipe, deviceId: string): void {
  closeSignIn(recipeKey(recipe, deviceId));
}

export function recipeKey(recipe: DeviceCodeRecipe, deviceId: string): string {
  return signInKey(recipe.engine.name, deviceId);
}

function ptyStarter(spawnPty: SpawnPty, bin: string, args: readonly string[], env: Record<string, string>): LoginStarter {
  return (sink) => {
    const pty = spawnPty(bin, [...args], { name: "xterm-256color", cols: PTY_COLUMNS, rows: PTY_ROWS, env });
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
