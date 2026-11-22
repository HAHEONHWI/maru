import { spawn } from "node:child_process";
import { ENGINES } from "../engines/worker.js";
import { MethodError } from "../protocol/errors.js";
import {
  STOPPED_TEXT,
  cancelDeviceCodeLogin,
  confirmSignedIn,
  recipeKey,
  requireInstalled,
  signInFailed,
  startDeviceCodeLogin,
  waitDeviceCodeLogin,
  type DeviceCodeHost,
  type DeviceCodeRecipe,
  type DeviceWaitOutcome,
} from "./device-code-login.js";
import { lastOutputLine, openSignIn, releaseSignIn, waitForSignIn, type LoginStarter, type SignInOutcome } from "./sign-in.js";

export { deviceCodeIn } from "./device-code-login.js";

export const CODEX_KEY_TIMEOUT_MS = 30_000;

export const CODEX_DEVICE_CODE: DeviceCodeRecipe = { engine: ENGINES.codex, args: ["login", "--device-auth"] };

const KEY_ARGS = ["login", "--with-api-key"] as const;
const REDACTED = "[redacted]";

export type CodexWaitOutcome = DeviceWaitOutcome;

export type CodexHost = DeviceCodeHost;

function scrubbed(text: string, secret: string): string {
  return text.split(secret).join(REDACTED);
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

export function startCodexLogin(host: CodexHost, deviceId: string): Promise<{ readonly url: string; readonly userCode: string }> {
  return startDeviceCodeLogin(host, CODEX_DEVICE_CODE, deviceId);
}

export function waitCodexLogin(runEnv: NodeJS.ProcessEnv, deviceId: string, waitMs?: number): Promise<CodexWaitOutcome> {
  return waitDeviceCodeLogin(runEnv, CODEX_DEVICE_CODE, deviceId, waitMs);
}

export async function signInCodexWithKey(runEnv: NodeJS.ProcessEnv, deviceId: string, apiKey: string): Promise<SignInOutcome> {
  await requireInstalled(ENGINES.codex, runEnv);
  const session = openSignIn(recipeKey(CODEX_DEVICE_CODE, deviceId), keyStarter(runEnv, apiKey));
  await waitForSignIn(session, () => session.exited || session.stopped !== null, CODEX_KEY_TIMEOUT_MS);
  const stopped = session.stopped;
  const exited = session.exited;
  releaseSignIn(session, "timeout");
  if (stopped !== null) return signInFailed(STOPPED_TEXT[stopped]);
  if (!exited) return signInFailed("Codex did not answer in time");
  if (session.missing) throw new MethodError("unavailable", "Codex is not installed on this device");
  if (session.exitCode !== 0) {
    const detail = scrubbed(lastOutputLine(scrubbed(session.output, apiKey)), apiKey);
    return signInFailed(detail.length > 0 ? detail : "Codex did not accept the key");
  }
  return confirmSignedIn(ENGINES.codex, runEnv);
}

export function cancelCodexLogin(deviceId: string): void {
  cancelDeviceCodeLogin(CODEX_DEVICE_CODE, deviceId);
}
