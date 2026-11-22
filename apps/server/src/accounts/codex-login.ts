import { spawn } from "node:child_process";
import { ptyEnv, type SpawnPty } from "@chaeyn/maru-runner";
import { ENGINES, detectEngine, engineRunner, readSignIn } from "../engines/worker.js";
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

const STOPPED_TEXT: Readonly<Record<StopReason, string>> = {
  timeout: "the sign-in timed out; start again",
  cancel: "the sign-in was cancelled",
  replaced: "a newer sign-in replaced this one",
};

export type CodexWaitOutcome = SignInOutcome | { readonly outcome: "pending" };

export interface CodexHost {
  readonly runEnv: NodeJS.ProcessEnv;
  readonly loadPty: () => Promise<SpawnPty>;
}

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

function ptyStarter(spawnPty: SpawnPty, env: Record<string, string>): LoginStarter {
  return (sink) => {
    const pty = spawnPty(ENGINES.codex.bin, [...DEVICE_ARGS], { name: "xterm-256color", cols: PTY_COLUMNS, rows: PTY_ROWS, env });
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

function keyStarter(env: NodeJS.ProcessEnv, apiKey: string): LoginStarter {
  return (sink) => {
    const child = spawn(ENGINES.codex.bin, [...KEY_ARGS], { env, stdio: ["pipe", "pipe", "pipe"] });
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

async function requireCodex(runEnv: NodeJS.ProcessEnv): Promise<void> {
  const found = await detectEngine(ENGINES.codex, engineRunner(runEnv));
  if (!found.installed) throw new MethodError("unavailable", "Codex is not installed on this device");
}

async function confirmSignedIn(runEnv: NodeJS.ProcessEnv): Promise<SignInOutcome> {
  const state = await readSignIn(ENGINES.codex, engineRunner(runEnv));
  if (state === "signed-in") return { outcome: "ok" };
  return failed("Codex finished the sign-in but codex login status does not report a sign-in");
}

async function loadSpawnPty(host: CodexHost): Promise<SpawnPty> {
  try {
    return await host.loadPty();
  } catch {
    throw new MethodError("unavailable", "a terminal cannot start on this device, so the Codex sign-in cannot run");
  }
}

export async function startCodexLogin(host: CodexHost, deviceId: string): Promise<{ readonly url: string; readonly userCode: string }> {
  await requireCodex(host.runEnv);
  const spawnPty = await loadSpawnPty(host);
  let session: SignInSession;
  try {
    session = openSignIn(codexKey(deviceId), ptyStarter(spawnPty, ptyEnv(host.runEnv)));
  } catch {
    throw new MethodError("unavailable", "Codex sign-in did not start");
  }
  await waitForSignIn(session, () => session.exited || deviceCodeIn(session.output) !== null, CODEX_CODE_TIMEOUT_MS);
  const found = deviceCodeIn(session.output);
  if (found !== null && !session.exited && session.stopped === null) return found;
  releaseSignIn(session);
  const detail = lastOutputLine(session.output);
  throw new MethodError("unavailable", detail.length > 0 ? `Codex sign-in did not start: ${detail}` : "Codex sign-in did not start");
}

export async function waitCodexLogin(runEnv: NodeJS.ProcessEnv, deviceId: string, waitMs = CODEX_WAIT_MS): Promise<CodexWaitOutcome> {
  const session = pendingSignIn(codexKey(deviceId));
  if (session === undefined) return failed("no Codex sign-in is open for this device; start again");
  await waitForSignIn(session, () => session.exited || session.stopped !== null, waitMs);
  if (session.stopped !== null) return failed(STOPPED_TEXT[session.stopped]);
  if (!session.exited) return { outcome: "pending" };
  releaseSignIn(session);
  if (session.exitCode !== 0) {
    const detail = lastOutputLine(session.output);
    return failed(detail.length > 0 ? detail : "the Codex sign-in failed");
  }
  return confirmSignedIn(runEnv);
}

export async function signInCodexWithKey(runEnv: NodeJS.ProcessEnv, deviceId: string, apiKey: string): Promise<SignInOutcome> {
  await requireCodex(runEnv);
  const session = openSignIn(codexKey(deviceId), keyStarter(runEnv, apiKey));
  await waitForSignIn(session, () => session.exited || session.stopped !== null, CODEX_KEY_TIMEOUT_MS);
  const stopped = session.stopped;
  const exited = session.exited;
  releaseSignIn(session, "timeout");
  if (stopped !== null) return failed(STOPPED_TEXT[stopped]);
  if (!exited) return failed("Codex did not answer in time");
  if (session.missing) throw new MethodError("unavailable", "Codex is not installed on this device");
  if (session.exitCode !== 0) {
    const detail = scrubbed(lastOutputLine(scrubbed(session.output, apiKey)), apiKey);
    return failed(detail.length > 0 ? detail : "Codex did not accept the key");
  }
  return confirmSignedIn(runEnv);
}

export function cancelCodexLogin(deviceId: string): void {
  closeSignIn(codexKey(deviceId));
}
