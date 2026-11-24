import { execFile, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import type { UsageAgentName, UsageLimit } from "@chaeyn/maru-protocol";
import { resolveEngine, withBinDir } from "../engines/resolve.js";
import {
  grokFailure,
  parseAntigravityQuota,
  parseClaudeUsage,
  parseCodexRateLimits,
  parseCursorPlan,
  parseGrokUsage,
} from "./parse.js";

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
};

type Source = {
  readonly bin: string;
  readonly installDirs: readonly string[];
  /** Absent when the CLI has no command that reports usage. */
  readonly read?: (path: string, deps: UsageDeps) => Promise<AgentReading>;
};

/**
 * Where each agent reports its usage, as checked against that CLI's own output.
 * Claude: `claude -p /usage`. Antigravity: `agy -p /quota` (not `/credits`).
 * Cursor: `cursor-agent about` names the plan and reports no figure.
 * Grok: `grok usage --json`. Codex: app-server `account/rateLimits/read` (the documented fields; that binary was not run for this parser).
 */
export const SOURCES: Readonly<Record<UsageAgentName, Source>> = {
  claude: {
    bin: "claude",
    installDirs: ["~/.claude/local"],
    read: async (path, deps) => figures(null, parseClaudeUsage(await deps.exec(path, ["-p", "/usage"]), deps.now())),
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
    read: async (path, deps) => ({
      plan: parseCursorPlan(await deps.exec(path, ["about", "--format", "json"])),
      limits: [],
      unknown: "Cursor CLI reports no usage",
    }),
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
  const cleaned = (line ?? "the command failed").replace(/(?:^|\s)(?:[A-Za-z]:)?[/\\][^\s]+/g, "").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : "the command failed";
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

async function readGrok(path: string, deps: UsageDeps): Promise<AgentReading> {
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
  { jsonrpc: "2.0", id: 2, method: "account/rateLimits/read" },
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
    child.on("exit", () => {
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
