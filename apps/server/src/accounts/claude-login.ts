import { spawn } from "node:child_process";
import { ENGINES } from "../engines/worker.js";
import { MethodError } from "../protocol/errors.js";
import {
  SIGN_IN_SESSION_MS,
  cleanOutput,
  closeSignIn,
  closeSignIns,
  lastOutputLine,
  openSignIn,
  pendingSignIn,
  releaseSignIn,
  signInKey,
  waitForSignIn,
  requireEngineCommand,
  type LoginStarter,
} from "./sign-in.js";

export const LOGIN_URL_TIMEOUT_MS = 30_000;
export const LOGIN_CODE_TIMEOUT_MS = 60_000;
export const LOGIN_SESSION_MS = SIGN_IN_SESSION_MS;

const URL_PATTERN = /https:\/\/claude\.(?:ai|com)\/[A-Za-z0-9/._~%-]*oauth\/authorize\?[A-Za-z0-9._~%&=+#-]+/g;
const SUCCESS_LINE = "Login successful";

let loginCommand: readonly string[] | null = null;
let loginEnv: Readonly<Record<string, string>> = {};

export function setClaudeLoginCommand(command: readonly string[] | null, env: Readonly<Record<string, string>> = {}): void {
  loginCommand = command;
  loginEnv = env;
}

function claudeKey(accountId: string): string {
  return signInKey("claude", accountId);
}

export function loginUrlIn(output: string): string | null {
  const found = cleanOutput(output).match(URL_PATTERN);
  return found?.at(-1) ?? null;
}

function lastLine(output: string): string {
  return lastOutputLine(output, (line) => line.replace(/^Paste code here if prompted >\s*/, ""));
}

function childEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === "string") env[key] = value;
  }
  return { ...env, ...loginEnv, BROWSER: "true" };
}

function claudeStarter(bin: string, args: readonly string[], env: NodeJS.ProcessEnv): LoginStarter {
  return (sink) => {
    const child = spawn(bin, [...args], { env, stdio: ["pipe", "pipe", "pipe"] });
    const read = (chunk: Buffer): void => {
      sink.output(chunk.toString("utf8"));
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.stdin.on("error", () => undefined);
    child.on("error", (error: NodeJS.ErrnoException) => {
      sink.exit(null, error.code === "ENOENT");
    });
    child.on("exit", (code) => {
      sink.exit(code, false);
    });
    return {
      write: (data) => {
        child.stdin.write(data);
      },
      kill: () => {
        child.kill("SIGTERM");
      },
    };
  };
}

export async function startClaudeLogin(accountId: string, runEnv: NodeJS.ProcessEnv = process.env): Promise<{ readonly url: string }> {
  const command = loginCommand ?? [ENGINES.claude.bin, "auth", "login"];
  const [bin, ...args] = command;
  if (bin === undefined) throw new MethodError("unavailable", "no Claude Code command");
  const found = await requireEngineCommand({ ...ENGINES.claude, bin }, childEnv(runEnv));
  const session = openSignIn(claudeKey(accountId), claudeStarter(found.path, args, found.env));
  await waitForSignIn(session, () => session.exited || loginUrlIn(session.output) !== null, LOGIN_URL_TIMEOUT_MS);
  const url = loginUrlIn(session.output);
  if (url !== null && !session.exited) return { url };
  releaseSignIn(session);
  if (session.missing) throw new MethodError("unavailable", "Claude Code is not installed on this device");
  const detail = lastLine(session.output);
  throw new MethodError("unavailable", detail.length > 0 ? `Claude Code sign-in did not start: ${detail}` : "Claude Code sign-in did not start");
}

export async function finishClaudeLogin(
  accountId: string,
  code: string,
): Promise<{ readonly outcome: "ok" } | { readonly outcome: "failed"; readonly error: string }> {
  const session = pendingSignIn(claudeKey(accountId));
  if (session === undefined || session.exited) {
    closeSignIn(claudeKey(accountId));
    return { outcome: "failed", error: "no sign-in is open for this account; start again" };
  }
  const trimmed = code.trim();
  if (!/^[A-Za-z0-9_#.~-]{8,1024}$/.test(trimmed)) {
    return { outcome: "failed", error: "that is not a sign-in code" };
  }
  const before = session.output.length;
  session.handle.write(`${trimmed}\n`);
  const exited = await waitForSignIn(session, () => session.exited, LOGIN_CODE_TIMEOUT_MS);
  const after = session.output.slice(before);
  const succeeded = exited && (session.exitCode === 0 || after.includes(SUCCESS_LINE));
  const failure = exited ? lastLine(after) : "Claude Code did not answer in time";
  releaseSignIn(session);
  if (succeeded) return { outcome: "ok" };
  return { outcome: "failed", error: failure.length > 0 ? failure : "the sign-in failed" };
}

export function cancelClaudeLogin(accountId: string): void {
  closeSignIn(claudeKey(accountId));
}

export function cancelAllClaudeLogins(): void {
  closeSignIns(claudeKey(""));
}
