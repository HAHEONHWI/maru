import { spawn, type ChildProcess } from "node:child_process";
import { MethodError } from "../protocol/errors.js";

export const LOGIN_URL_TIMEOUT_MS = 30_000;
export const LOGIN_CODE_TIMEOUT_MS = 60_000;
export const LOGIN_SESSION_MS = 15 * 60 * 1000;

const URL_PATTERN = /https:\/\/claude\.(?:ai|com)\/[A-Za-z0-9/._~%-]*oauth\/authorize\?[A-Za-z0-9._~%&=+#-]+/g;
const SUCCESS_LINE = "Login successful";
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI = new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|${ESC}\\[[0-9;?]*[ -/]*[@-~]`, "g");

type LoginSession = {
  readonly child: ChildProcess;
  output: string;
  exited: boolean;
  exitCode: number | null;
  missing: boolean;
  readonly waiters: Set<() => void>;
  readonly timer: ReturnType<typeof setTimeout>;
};

let loginCommand: readonly string[] | null = null;
let loginEnv: Readonly<Record<string, string>> = {};

export function setClaudeLoginCommand(command: readonly string[] | null, env: Readonly<Record<string, string>> = {}): void {
  loginCommand = command;
  loginEnv = env;
}

const sessions = new Map<string, LoginSession>();

export function loginUrlIn(output: string): string | null {
  const found = output.replace(ANSI, "").match(URL_PATTERN);
  return found?.at(-1) ?? null;
}

function lastLine(output: string): string {
  const lines = output
    .replace(ANSI, "")
    .split(/\r?\n|\r/)
    .map((line) => line.replace(/^Paste code here if prompted >\s*/, "").trim())
    .filter((line) => line.length > 0);
  return (lines.at(-1) ?? "").slice(0, 500);
}

function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  return { ...env, ...loginEnv, BROWSER: "true" };
}

function ended(session: LoginSession): boolean {
  return session.exited;
}

function wake(session: LoginSession): void {
  for (const waiter of session.waiters) waiter();
}

function waitFor(session: LoginSession, done: () => boolean, ms: number): Promise<boolean> {
  if (done()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const check = (): void => {
      if (!done()) return;
      finish(true);
    };
    const finish = (value: boolean): void => {
      clearTimeout(timer);
      session.waiters.delete(check);
      resolve(value);
    };
    const timer = setTimeout(() => {
      finish(done());
    }, ms);
    session.waiters.add(check);
  });
}

function stop(accountId: string): void {
  const session = sessions.get(accountId);
  if (session === undefined) return;
  sessions.delete(accountId);
  clearTimeout(session.timer);
  if (!session.exited) session.child.kill("SIGTERM");
}

export async function startClaudeLogin(accountId: string): Promise<{ readonly url: string }> {
  stop(accountId);
  const command = loginCommand ?? ["claude", "auth", "login"];
  const [bin, ...args] = command;
  if (bin === undefined) throw new MethodError("unavailable", "no Claude Code command");
  const child = spawn(bin, args, { env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
  const session: LoginSession = {
    child,
    output: "",
    exited: false,
    exitCode: null,
    missing: false,
    waiters: new Set(),
    timer: setTimeout(() => {
      stop(accountId);
    }, LOGIN_SESSION_MS),
  };
  session.timer.unref();
  sessions.set(accountId, session);
  const read = (chunk: Buffer): void => {
    session.output = (session.output + chunk.toString("utf8")).slice(-32_768);
    wake(session);
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  child.stdin.on("error", () => undefined);
  child.on("error", (error: NodeJS.ErrnoException) => {
    session.missing = error.code === "ENOENT";
    session.exited = true;
    wake(session);
  });
  child.on("exit", (code) => {
    session.exited = true;
    session.exitCode = code;
    wake(session);
  });
  await waitFor(session, () => ended(session) || loginUrlIn(session.output) !== null, LOGIN_URL_TIMEOUT_MS);
  const url = loginUrlIn(session.output);
  if (url !== null && !ended(session)) return { url };
  stop(accountId);
  if (session.missing) throw new MethodError("unavailable", "Claude Code is not installed on this device");
  const detail = lastLine(session.output);
  throw new MethodError("unavailable", detail.length > 0 ? `Claude Code sign-in did not start: ${detail}` : "Claude Code sign-in did not start");
}

export async function finishClaudeLogin(
  accountId: string,
  code: string,
): Promise<{ readonly outcome: "ok" } | { readonly outcome: "failed"; readonly error: string }> {
  const session = sessions.get(accountId);
  if (session === undefined || session.exited) {
    stop(accountId);
    return { outcome: "failed", error: "no sign-in is open for this account; start again" };
  }
  const trimmed = code.trim();
  if (!/^[A-Za-z0-9_#.~-]{8,1024}$/.test(trimmed)) {
    return { outcome: "failed", error: "that is not a sign-in code" };
  }
  const before = session.output.length;
  session.child.stdin?.write(`${trimmed}\n`);
  await waitFor(session, () => ended(session), LOGIN_CODE_TIMEOUT_MS);
  const after = session.output.slice(before);
  const exited = ended(session);
  const succeeded = exited && (session.exitCode === 0 || after.includes(SUCCESS_LINE));
  const failure = exited ? lastLine(after) : "Claude Code did not answer in time";
  stop(accountId);
  if (succeeded) return { outcome: "ok" };
  return { outcome: "failed", error: failure.length > 0 ? failure : "the sign-in failed" };
}

export function cancelClaudeLogin(accountId: string): void {
  stop(accountId);
}

export function cancelAllClaudeLogins(): void {
  for (const accountId of [...sessions.keys()]) stop(accountId);
}
