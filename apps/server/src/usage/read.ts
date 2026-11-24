import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { UsageAgentName, UsageLimit } from "@chaeyn/maru-protocol";
import { resolveEngine, withBinDir } from "../engines/resolve.js";
import {
  grokFailure,
  parseAntigravityQuota,
  parseClaudeControl,
  parseClaudeUsage,
  parseCodexRateLimits,
  parseCursorPeriod,
  parseCursorPlan,
  parseGrokBilling,
  parseGrokUsage,
} from "./parse.js";

/**
 * Codex, Cursor, Grok, and Claude figures follow the reads in t3code (MIT):
 * app-server `account/rateLimits/read`, Cursor `GetCurrentPeriodUsage`, Grok billing credits,
 * and the Claude Agent SDK `get_usage` control request. The code here is ours.
 * A token from a CLI auth file is sent on that one request and is never logged or returned.
 */

export const READ_TIMEOUT_MS = 45_000;
const OUTPUT_LIMIT = 1_000_000;

/** What one agent CLI said about its plan. `unknown` is set when it gave no figure. */
export type AgentReading = {
  readonly plan: string | null;
  readonly limits: readonly UsageLimit[];
  readonly unknown: string | null;
};

/** The outside world a reading needs. Tests pass fakes, so no real agent CLI ever runs. */
export type UsageDeps = {
  readonly now: () => Date;
  /** The CLI's path, or null when it is not installed. */
  readonly locate: (bin: string, installDirs: readonly string[]) => Promise<string | null>;
  /** Runs a command to its end and returns what it printed. Rejects on failure or timeout. */
  readonly exec: (path: string, args: readonly string[]) => Promise<string>;
  /** Asks the Codex app server for its rate limits and returns the JSON-RPC result. */
  readonly codexRateLimits: (path: string) => Promise<unknown>;
  /** Claude `get_usage` body. Null when that control request fails. */
  readonly claudeControl: (path: string) => Promise<unknown>;
  /** Cursor `GetCurrentPeriodUsage` JSON. Rejects when the stored session cannot be used. */
  readonly cursorPeriod: () => Promise<unknown>;
  /** Grok billing JSON. Rejects when the stored key cannot be used. */
  readonly grokBilling: () => Promise<unknown>;
};

type Source = {
  readonly bin: string;
  readonly installDirs: readonly string[];
  /** Absent when the CLI has no command that reports usage. */
  readonly read?: (path: string, deps: UsageDeps) => Promise<AgentReading>;
};

/**
 * Where each agent reports its usage.
 * Claude tries `get_usage`, then `claude -p /usage`. Antigravity: `agy -p /quota` (not `/credits`).
 * Cursor: the dashboard call the CLI makes, after `cursor-agent about` names the plan.
 * Grok: the billing call the CLI makes, then `grok usage --json`.
 * Codex: app-server `account/rateLimits/read`.
 */
export const SOURCES: Readonly<Record<UsageAgentName, Source>> = {
  claude: {
    bin: "claude",
    installDirs: ["~/.claude/local"],
    read: readClaude,
  },
  codex: {
    bin: "codex",
    installDirs: [],
    read: async (path, deps) => {
      const usage = parseCodexRateLimits(await deps.codexRateLimits(path), deps.now());
      return figures(usage.plan, usage.limits);
    },
  },
  cursor: {
    bin: "cursor-agent",
    installDirs: [],
    read: readCursor,
  },
  grok: { bin: "grok", installDirs: ["~/.grok/bin"], read: readGrok },
  antigravity: {
    bin: "agy",
    installDirs: [],
    read: async (path, deps) => figures(null, parseAntigravityQuota(await deps.exec(path, ["-p", "/quota"]))),
  },
};

const AGENT_LABEL: Readonly<Record<UsageAgentName, string>> = {
  claude: "Claude",
  codex: "Codex",
  cursor: "Cursor",
  grok: "Grok",
  antigravity: "Antigravity",
};

const UNKNOWN_MAX = 200;

/** A failed CLI, as a short phrase with no file path. The protocol `unknown` field holds at most 200 characters. */
export function readFailure(agent: UsageAgentName, error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const known = agent === "grok" ? grokFailure(message) : null;
  const detail = known ?? commandDetail(message);
  return clip(`Couldn't read ${AGENT_LABEL[agent]} usage: ${detail}`);
}

function commandDetail(message: string): string {
  const line = message
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0 && !part.startsWith("Command failed:"));
  const cleaned = scrub(line ?? "the command failed")
    .replace(/(?:^|\s)(?:[A-Za-z]:)?[/\\][^\s]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : "the command failed";
}

/** A failure phrase must not carry a bearer token or another secret the CLI printed. */
function scrub(text: string): string {
  return text.replace(/bearer\s+\S+/gi, "bearer").replace(/\b(?:sk|rk|ghp|xai|ya29)-[A-Za-z0-9_-]{8,}\b/gi, "");
}

function clip(text: string): string {
  return text.length <= UNKNOWN_MAX ? text : `${text.slice(0, UNKNOWN_MAX - 1)}…`;
}

export async function readAgent(agent: UsageAgentName, deps: UsageDeps): Promise<AgentReading> {
  const source = SOURCES[agent];
  const path = await deps.locate(source.bin, source.installDirs);
  if (path === null) return { plan: null, limits: [], unknown: "Not installed" };
  if (source.read === undefined) return { plan: null, limits: [], unknown: "No usage command" };
  try {
    return await source.read(path, deps);
  } catch (error) {
    return { plan: null, limits: [], unknown: readFailure(agent, error) };
  }
}

function figures(plan: string | null, limits: readonly UsageLimit[]): AgentReading {
  return { plan, limits, unknown: limits.length === 0 ? "No usage reported" : null };
}

async function readClaude(path: string, deps: UsageDeps): Promise<AgentReading> {
  const control = await deps.claudeControl(path).catch(() => null);
  if (control !== null) {
    const parsed = parseClaudeControl(control);
    if (parsed.answered) return figures(parsed.plan, parsed.limits);
  }
  return figures(null, parseClaudeUsage(await deps.exec(path, ["-p", "/usage"]), deps.now()));
}

async function readCursor(path: string, deps: UsageDeps): Promise<AgentReading> {
  const plan = await deps
    .exec(path, ["about", "--format", "json"])
    .then(parseCursorPlan)
    .catch(() => null);
  try {
    const limits = parseCursorPeriod(await deps.cursorPeriod());
    if (limits.length === 0) return { plan, limits: [], unknown: "Cursor CLI reports no usage" };
    return { plan, limits, unknown: null };
  } catch (error) {
    if (error instanceof Error && error.message === "not signed in") return { plan, limits: [], unknown: "Not signed in" };
    throw error;
  }
}

const GROK_PRIVACY = "Switch your xAI account to Privacy Mode to show Grok usage limits.";

async function readGrok(path: string, deps: UsageDeps): Promise<AgentReading> {
  try {
    const parsed = parseGrokBilling(await deps.grokBilling());
    if (parsed.limits.length > 0) return figures(parsed.plan, parsed.limits);
  } catch (error) {
    if (error instanceof Error && error.message === "privacy mode") return { plan: null, limits: [], unknown: GROK_PRIVACY };
  }
  try {
    const parsed = parseGrokUsage(await deps.exec(path, ["usage", "--json"]));
    if (parsed.limits.length > 0) return figures(parsed.plan, parsed.limits);
    return { plan: parsed.plan, limits: [], unknown: parsed.unknown };
  } catch (error) {
    return { plan: null, limits: [], unknown: readFailure("grok", error) };
  }
}

export function systemUsageDeps(env: NodeJS.ProcessEnv, now: () => Date): UsageDeps {
  return {
    now,
    locate: async (bin, installDirs) => {
      const found = await resolveEngine({ label: bin, bin, installDirs }, env);
      return found.found ? found.path : null;
    },
    exec: (path, args) => run(path, args, withBinDir(env, path)),
    codexRateLimits: (path) => codexRateLimits(path, withBinDir(env, path)),
    claudeControl: (path) => claudeControl(path, withBinDir(env, path)),
    cursorPeriod: () => cursorPeriod(env),
    grokBilling: () => grokBilling(env),
  };
}

function run(path: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      path,
      [...args],
      { cwd: tmpdir(), env, timeout: READ_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT, windowsHide: true },
      (error, stdout) => {
        if (error === null) resolve(stdout);
        else reject(error instanceof Error ? error : new Error("command failed"));
      },
    );
  });
}

const CODEX_REQUESTS = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "maru", version: "0" } } },
  { jsonrpc: "2.0", method: "initialized" },
  { jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: null },
];

/** One `account/rateLimits/read` over `codex app-server`'s JSON lines on stdio. */
function codexRateLimits(path: string, env: NodeJS.ProcessEnv): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(path, ["app-server"], { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const timer = setTimeout(() => {
      finish(new Error("codex app-server timed out"));
    }, READ_TIMEOUT_MS);
    const lines = createInterface({ input: child.stdout });
    let done = false;
    function finish(error: Error | null, result?: unknown): void {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      child.kill();
      if (error === null) resolve(result);
      else reject(error);
    }
    lines.on("line", (line) => {
      const reply = parseLine(line);
      if (reply?.["id"] !== 2) return;
      if (reply["error"] !== undefined) finish(new Error("codex refused the rate limit read"));
      else finish(null, reply["result"]);
    });
    child.on("error", (error) => {
      finish(error);
    });
    // `close` runs after every line, including when the process exits before a reply.
    lines.on("close", () => {
      finish(new Error("codex app-server exited"));
    });
    // The app server stops when its input closes, so the input stays open until the reply.
    child.stdin.write(CODEX_REQUESTS.map((request) => JSON.stringify(request)).join("\n") + "\n");
  });
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const CLAUDE_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompts", "none", "--tools", ""] as const;

/** One `get_usage` control request. Null when the CLI does not answer, so the text parser can run. */
function claudeControl(path: string, env: NodeJS.ProcessEnv): Promise<unknown> {
  return new Promise((resolve) => {
    const child = spawn(path, [...CLAUDE_ARGS], { cwd: tmpdir(), env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const timer = setTimeout(() => {
      finish(null);
    }, READ_TIMEOUT_MS);
    const lines = createInterface({ input: child.stdout });
    let done = false;
    function finish(result: unknown): void {
      if (done) return;
      done = true;
      clearTimeout(timer);
      lines.close();
      child.kill();
      resolve(result);
    }
    lines.on("line", (line) => {
      const message = parseLine(line);
      if (message?.["type"] !== "control_response") return;
      const response = record(message["response"]);
      if (response === null) return;
      if (response["request_id"] !== undefined && response["request_id"] !== "1") return;
      if (response["subtype"] !== "success") finish(null);
      else finish(response["response"] ?? null);
    });
    child.on("error", () => {
      finish(null);
    });
    lines.on("close", () => {
      finish(null);
    });
    const request = { type: "control_request", request_id: "1", request: { subtype: "get_usage", skip_behaviors: true } };
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });
}

const HTTP_MS = 15_000;
const CURSOR_ENDPOINT = "https://api2.cursor.sh";
const GROK_USAGE_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
/** Published Grok CLI sign-in clients. Not a user id. Same selection t3code uses. */
const GROK_CLIENTS = ["https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828", "https://accounts.x.ai/sign-in"] as const;
const GROK_CUSTOM_ENV = [
  "GROK_OIDC_ISSUER",
  "GROK_OIDC_CLIENT_ID",
  "GROK_OAUTH2_ISSUER",
  "GROK_OAUTH2_CLIENT_ID",
  "GROK_OAUTH2_PRINCIPAL_TYPE",
  "GROK_OAUTH2_PRINCIPAL_ID",
  "GROK_AUTH_PROVIDER_COMMAND",
  "GROK_LOCAL_AUTH",
  "GROK_CLI_CHAT_PROXY_BASE_URL",
  "GROK_MODELS_BASE_URL",
  "GROK_CONFIG",
  "GROK_CONFIG_PATH",
] as const;
const GROK_CUSTOM_CONFIG = /^\s*(?:\[\[?\s*)?["']?(?:auth|grok_com_config|endpoints)["']?\s*[.\]=]/m;

/** Where `cursor-agent` stores its bearer token. `domain` is `cursor`. */
export function cursorAuthFile(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === "win32") {
    const base = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
    return join(base, "Cursor", "auth.json");
  }
  if (platform === "darwin") return join(home, ".cursor", "auth.json");
  const base = env.XDG_CONFIG_HOME?.trim() || join(home, ".config");
  return join(base, "cursor", "auth.json");
}

export function cursorEndpoint(env: NodeJS.ProcessEnv): string {
  return (env.CURSOR_API_ENDPOINT?.trim() || CURSOR_ENDPOINT).replace(/\/$/, "");
}

export function cursorAccessToken(parsed: unknown): string | null {
  const token = record(parsed)?.["accessToken"];
  return typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
}

/**
 * The default xAI sign-in key, or null when the file is absent, is an API key, or a custom deployment
 * would pick a different account. The caller then asks the CLI instead.
 */
export function grokAuthKey(env: NodeJS.ProcessEnv, read: (path: string) => string | null, home: string): string | null {
  if ((env.XAI_API_KEY ?? "").trim().length > 0) return null;
  if (GROK_CUSTOM_ENV.some((name) => (env[name] ?? "").trim().length > 0)) return null;
  const base = env.GROK_HOME?.trim() || join(home, ".grok");
  for (const name of ["config.toml", "managed_config.toml", "requirements.toml"]) {
    const config = read(join(base, name));
    if (config !== null && GROK_CUSTOM_CONFIG.test(config)) return null;
  }
  for (const name of ["managed_config.toml", "requirements.toml"]) {
    const config = read(join("/etc/grok", name));
    if (config !== null && GROK_CUSTOM_CONFIG.test(config)) return null;
  }
  const raw = env.GROK_AUTH?.trim() || read(join(base, "auth.json"));
  if (raw === null || raw.length === 0) return null;
  const root = record(parseJson(raw));
  if (root === null) return null;
  const credential = GROK_CLIENTS.map((client) => record(root[client])).find((entry) => entry !== null) ?? null;
  if (credential === null || credential["auth_mode"] === "api_key") return null;
  const key = credential["key"];
  return typeof key === "string" && key.trim().length > 0 ? key.trim() : null;
}

function cursorPeriod(env: NodeJS.ProcessEnv): Promise<unknown> {
  const home = homeOf(env);
  const token = cursorAccessToken(parseJson(readText(cursorAuthFile(process.platform, env, home))));
  if (token === null) return Promise.reject(new Error("not signed in"));
  const url = `${cursorEndpoint(env)}/aiserver.v1.DashboardService/GetCurrentPeriodUsage`;
  return requestJson(url, {
    method: "POST",
    token,
    body: "{}",
    headers: { "content-type": "application/json", "connect-protocol-version": "1", "x-cursor-client-type": "cli" },
  });
}

function grokBilling(env: NodeJS.ProcessEnv): Promise<unknown> {
  const token = grokAuthKey(env, readText, homeOf(env));
  if (token === null) return Promise.reject(new Error("not signed in"));
  return requestJson(GROK_USAGE_URL, { method: "GET", token, body: null, headers: { accept: "application/json" } });
}

async function requestJson(
  url: string,
  init: { method: "GET" | "POST"; token: string; body: string | null; headers: Record<string, string> },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      headers: { ...init.headers, authorization: `Bearer ${init.token}` },
      signal: AbortSignal.timeout(HTTP_MS),
      ...(init.body === null ? {} : { body: init.body }),
    });
  } catch (error) {
    throw new Error("the usage request failed", { cause: error });
  }
  const text = await response.text();
  if (response.status === 403 && text.includes("WKE=privacy-mode:")) throw new Error("privacy mode");
  if (!response.ok) throw new Error("the usage request failed");
  const parsed = parseJson(text);
  if (parsed === null) throw new Error("the usage request failed");
  return parsed;
}

function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
}

function readText(path: string): string | null {
  try {
    const text = readFileSync(path, "utf8");
    return text.length > 1_000_000 ? null : text;
  } catch {
    return null;
  }
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
