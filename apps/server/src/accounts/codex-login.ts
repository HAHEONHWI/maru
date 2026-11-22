import { spawn } from "node:child_process";
import { ptyEnv, type SpawnPty } from "@chaeyn/maru-runner";
import { ENGINES, readSignIn, engineRunner } from "../engines/worker.js";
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
  type EngineCommand,
  type LoginStarter,
  type SignInOutcome,
  type SignInProgress,
  type SignInSession,
  SIGN_IN_SESSION_MS,
  SILENT_PROGRESS,
  STOPPED_TEXT,
} from "./sign-in.js";

export const CODEX_CODE_TIMEOUT_MS = 30_000;
export const CODEX_WAIT_MS = 25_000;
export const CODEX_KEY_TIMEOUT_MS = 30_000;

const DEVICE_ARGS = ["login", "--device-auth"] as const;
const KEY_ARGS = ["login", "--with-api-key"] as const;
const PTY_COLUMNS = 200;
const PTY_ROWS = 40;
const DEVICE_URL = /https:\/\/[^\s"'<>]+(?=\s)/;
const USER_CODE = /(?<![A-Za-z0-9-])[A-Z0-9]{4,12}(?:-[A-Z0-9]{4,12})+(?=\s)/;
const REDACTED = "[redacted]";


export type CodexWaitOutcome = SignInOutcome | { readonly outcome: "pending" };

export interface CodexHost {
  readonly runEnv: NodeJS.ProcessEnv;
  readonly loadPty: () => Promise<SpawnPty>;
  readonly progress?: SignInProgress;
  readonly signedIn?: () => Promise<void>;
}

const settling = new Map<string, Promise<SignInOutcome>>();

function codexKey(deviceId: string): string {
  return signInKey("codex", deviceId);
}

function failed(error: string): SignInOutcome {
  return { outcome: "failed", error };
}

export function deviceCodeIn(output: string): { readonly url: string; readonly userCode: string } | null {
  const text = cleanOutput(output);
  const url = DEVICE_URL.exec(text)?.[0];
  if (url === undefined) return null;
  const userCode = USER_CODE.exec(text.replace(DEVICE_URL, " "))?.[0];
  if (userCode === undefined) return null;
  return { url, userCode };
}

function scrubbed(text: string, secret: string): string {
  return text.split(secret).join(REDACTED);
}

function ptyStarter(spawnPty: SpawnPty, bin: string, env: Record<string, string>): LoginStarter {
  return (sink) => {
    const pty = spawnPty(bin, [...DEVICE_ARGS], { name: "xterm-256color", cols: PTY_COLUMNS, rows: PTY_ROWS, env });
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

function keyStarter(codex: EngineCommand, apiKey: string): LoginStarter {
  return (sink) => {
    const child = spawn(codex.path, [...KEY_ARGS], { env: codex.env, stdio: ["pipe", "pipe", "pipe"] });
    const read = (chunk: Buffer): void => {
      sink.output(chunk.toString("utf8"));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.stdin.on("error", () => undefined);
    child.on("error", (error: NodeJS.ErrnoException) => {
      sink.exit(null, error.code === "ENOENT");
    });
    child.on("close", (code) => {
      sink.exit(code, false);
    });
    child.stdin.end(`${apiKey}\n`);
    return {
      write: () => undefined,
      kill: () => {
        child.kill("SIGTERM");
      },
    };
  };
}

function requireCodex(runEnv: NodeJS.ProcessEnv): Promise<EngineCommand> {
  return requireEngineCommand(ENGINES.codex, runEnv);
}

async function confirmSignedIn(runEnv: NodeJS.ProcessEnv, progress: SignInProgress, signedIn?: () => Promise<void>): Promise<SignInOutcome> {
  progress.emit("verifying");
  const state = await readSignIn(ENGINES.codex, engineRunner(runEnv));
  if (state !== "signed-in") {
    const error = "Codex finished the sign-in but codex login status does not report a sign-in";
    progress.emit("failed", { reason: error });
    return failed(error);
  }
  await signedIn?.().catch(() => undefined);
  progress.emit("done");
  return { outcome: "ok" };
}

function failedWith(progress: SignInProgress, error: string): SignInOutcome {
  progress.emit("failed", { reason: error });
  return failed(error);
}

async function loadSpawnPty(host: CodexHost): Promise<SpawnPty> {
  try {
    return await host.loadPty();
  } catch {
    throw new MethodError("unavailable", "a terminal cannot start on this device, so the Codex sign-in cannot run");
  }
}

export async function startCodexLogin(
  host: CodexHost,
  deviceId: string,
): Promise<{ readonly url: string; readonly userCode: string; readonly signIn: string }> {
  const progress = host.progress ?? SILENT_PROGRESS;
  progress.emit("preparing");
  try {
    return await openDeviceLogin(host, deviceId, progress);
  } catch (error) {
    progress.emit("failed", { reason: error instanceof Error ? error.message : "Codex sign-in did not start" });
    throw error;
  }
}

async function openDeviceLogin(
  host: CodexHost,
  deviceId: string,
  progress: SignInProgress,
): Promise<{ readonly url: string; readonly userCode: string; readonly signIn: string }> {
  const codex = await requireCodex(host.runEnv);
  const spawnPty = await loadSpawnPty(host);
  let session: SignInSession;
  try {
    session = openSignIn(codexKey(deviceId), ptyStarter(spawnPty, codex.path, ptyEnv(codex.env)), progress);
  } catch {
    throw new MethodError("unavailable", "Codex sign-in did not start");
  }
  await waitForSignIn(session, () => session.exited || deviceCodeIn(session.output) !== null, CODEX_CODE_TIMEOUT_MS);
  const found = deviceCodeIn(session.output);
  if (found !== null && !session.exited && session.stopped === null) {
    progress.emit("waiting-for-browser", found);
    settling.set(session.key, settleDeviceLogin(host, session));
    return { ...found, signIn: progress.id };
  }
  const detail = lastOutputLine(session.output);
  const message = detail.length > 0 ? `Codex sign-in did not start: ${detail}` : "Codex sign-in did not start";
  progress.emit("failed", { reason: message });
  releaseSignIn(session);
  throw new MethodError("unavailable", message);
}

async function settleDeviceLogin(host: CodexHost, session: SignInSession): Promise<SignInOutcome> {
  await waitForSignIn(session, () => session.exited || session.stopped !== null, SIGN_IN_SESSION_MS);
  if (session.stopped !== null) return failed(STOPPED_TEXT[session.stopped]);
  if (!session.exited) {
    releaseSignIn(session, "timeout");
    return failed(STOPPED_TEXT.timeout);
  }
  releaseSignIn(session);
  if (session.exitCode !== 0) {
    const detail = lastOutputLine(session.output);
    return failedWith(session.progress, detail.length > 0 ? detail : "the Codex sign-in failed");
  }
  return confirmSignedIn(host.runEnv, session.progress, host.signedIn);
}

export async function waitCodexLogin(deviceId: string, waitMs = CODEX_WAIT_MS): Promise<CodexWaitOutcome> {
  const key = codexKey(deviceId);
  const outcome = settling.get(key);
  if (outcome === undefined) return failed("no Codex sign-in is open for this device; start again");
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

export async function signInCodexWithKey(
  runEnv: NodeJS.ProcessEnv,
  deviceId: string,
  apiKey: string,
  progress: SignInProgress = SILENT_PROGRESS,
  signedIn?: () => Promise<void>,
): Promise<SignInOutcome> {
  progress.emit("preparing");
  let codex: EngineCommand;
  try {
    codex = await requireCodex(runEnv);
  } catch (error) {
    progress.emit("failed", { reason: error instanceof Error ? error.message : "Codex is not installed on this device" });
    throw error;
  }
  const session = openSignIn(codexKey(deviceId), keyStarter(codex, apiKey), progress);
  await waitForSignIn(session, () => session.exited || session.stopped !== null, CODEX_KEY_TIMEOUT_MS);
  const stopped = session.stopped;
  const exited = session.exited;
  if (stopped === null && !exited) progress.emit("failed", { reason: "Codex did not answer in time" });
  releaseSignIn(session, "timeout");
  if (stopped !== null) return failed(STOPPED_TEXT[stopped]);
  if (!exited) return failed("Codex did not answer in time");
  if (session.missing) {
    progress.emit("failed", { reason: "Codex is not installed on this device" });
    throw new MethodError("unavailable", "Codex is not installed on this device");
  }
  if (session.exitCode !== 0) {
    const detail = scrubbed(lastOutputLine(scrubbed(session.output, apiKey)), apiKey);
    return failedWith(progress, detail.length > 0 ? detail : "Codex did not accept the key");
  }
  return confirmSignedIn(runEnv, progress, signedIn);
}

export function cancelCodexLogin(deviceId: string): void {
  closeSignIn(codexKey(deviceId));
}
