/**
 * Claude Code as the only engine of the `agent` wire (spec 0027 §2.2).
 * Codex is a Worker engine, not a model on this wire.
 */
import { spawn } from "node:child_process";

export const CLAUDE_ADAPTER_PACKAGE = "@agentclientprotocol/claude-agent-acp";
export const CLAUDE_ADAPTER_VERSION = "0.108.1";

/** One CLI process per account stops after this long with no turn. */
export const CLAUDE_IDLE_MS = 10 * 60 * 1000;

/** Passed to `session/new` so the CLI's own tools stay off. */
export const CLAUDE_SESSION_OPTIONS = {
  tools: [] as readonly string[],
  allowedTools: ["mcp__maru"],
  settingSources: [] as readonly string[],
  persistSession: false,
} as const;

export const CLAUDE_ENGINE = {
  id: "claude",
  adapter: { package: CLAUDE_ADAPTER_PACKAGE, version: CLAUDE_ADAPTER_VERSION },
  protocol: 1,
  env: { CLAUDE_AGENT_ACP_PROTOCOL: "v1" },
  signInMethod: "auth/status",
  toolPrefix: "mcp__maru__",
  mcpServerName: "maru",
  idleMs: CLAUDE_IDLE_MS,
} as const;

export type ClaudeSignIn = {
  readonly signedIn: boolean;
  readonly kind: string;
};

export function claudeSessionFields(): { readonly _meta: { readonly claudeCode: { readonly options: typeof CLAUDE_SESSION_OPTIONS } } } {
  return { _meta: { claudeCode: { options: CLAUDE_SESSION_OPTIONS } } };
}

/**
 * `auth/status` as Claude Code's adapter reports it. The email is dropped
 * here. Callers must not log or store the raw payload.
 */
export function readClaudeSignIn(result: unknown): ClaudeSignIn {
  const state = readText(result, "state") ?? "missing";
  const account = readList(result, "accounts")[0];
  const kind = readText(account, "_meta", "claudeCode", "kind");
  const plan = readText(account, "_meta", "claudeCode", "plan");
  const parts = [state, kind, plan].filter((part): part is string => part !== undefined && part.length > 0);
  return { signedIn: state === "authenticated", kind: parts.join(" ") };
}

export type ClaudeCli = {
  readonly installed: boolean;
  readonly version: string | null;
};

/** `claude --version`, or not installed. A slow binary is treated as absent. */
export function detectClaudeCli(): Promise<ClaudeCli> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ClaudeCli): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawn("claude", ["--version"], { stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ installed: false, version: null });
    }, 2_000);
    let out = "";
    const stdout = child.stdout;
    stdout.setEncoding("utf8");
    stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.on("error", () => {
      finish({ installed: false, version: null });
    });
    child.on("close", (code) => {
      if (code !== 0) {
        finish({ installed: false, version: null });
        return;
      }
      const line = out.split("\n")[0]?.trim() ?? "";
      finish(line.length === 0 ? { installed: false, version: null } : { installed: true, version: line.slice(0, 80) });
    });
  });
}

export function claudeDoctorDetail(detected: ClaudeCli): string {
  const cli = detected.installed && detected.version !== null ? detected.version : "not installed";
  return `adapter ${CLAUDE_ADAPTER_PACKAGE}@${CLAUDE_ADAPTER_VERSION}, tools off, ${CLAUDE_ENGINE.signInMethod}, CLI ${cli}`;
}

function readText(value: unknown, ...keys: string[]): string | undefined {
  const found = readPath(value, keys);
  return typeof found === "string" ? found : undefined;
}

function readList(value: unknown, ...keys: string[]): unknown[] {
  const found = readPath(value, keys);
  return Array.isArray(found) ? found : [];
}

function readPath(value: unknown, keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
