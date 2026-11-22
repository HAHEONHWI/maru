import { spawn } from "node:child_process";
import { PERMISSION_MODES } from "@chaeyn/maru-protocol";
import type { PermissionMode } from "@chaeyn/maru-protocol";
import { acpEngine } from "./acp.js";
import { ACP_ENGINES, ACP_ENGINE_NAMES, type AcpEngineName } from "./acp-engines.js";

export const WORKER_ENGINES = ["claude", "codex", "cursor", ...ACP_ENGINE_NAMES] as const;

export type WorkerEngineName = (typeof WORKER_ENGINES)[number];

export interface WorkerEngine {
  readonly name: string;
  readonly label: string;
  readonly bin: string;
  readonly versionArgs: readonly string[];
  readonly signInArgs: readonly string[] | null;
  readonly transcript: "jsonl" | "live" | "none";
  readonly modes: Readonly<Partial<Record<PermissionMode, readonly string[]>>>;
}

const ACP_WORKER_ENGINES = Object.fromEntries(
  ACP_ENGINE_NAMES.map((name) => [name, acpEngine(ACP_ENGINES[name])]),
) as Readonly<Record<AcpEngineName, WorkerEngine>>;

export const ENGINES: Readonly<Record<WorkerEngineName, WorkerEngine>> = {
  ...ACP_WORKER_ENGINES,
  claude: {
    name: "claude",
    label: "Claude Code",
    bin: "claude",
    versionArgs: ["--version"],
    signInArgs: ["auth", "status"],
    transcript: "jsonl",
    modes: {
      "read-only": ["--permission-mode", "plan"],
      guarded: ["--permission-mode", "default"],
      workspace: ["--permission-mode", "acceptEdits"],
      full: ["--dangerously-skip-permissions"],
    },
  },
  codex: {
    name: "codex",
    label: "Codex",
    bin: "codex",
    versionArgs: ["--version"],
    signInArgs: ["login", "status"],
    transcript: "jsonl",
    modes: {
      "read-only": ["--sandbox", "read-only"],
      workspace: ["--sandbox", "workspace-write"],
      full: ["--dangerously-bypass-approvals-and-sandbox"],
    },
  },
  cursor: {
    name: "cursor",
    label: "Cursor CLI",
    bin: "cursor-agent",
    versionArgs: ["--version"],
    signInArgs: ["status"],
    transcript: "none",
    modes: {
      guarded: [],
      full: ["--force"],
    },
  },
};

export type Runner = (
  bin: string,
  args: readonly string[],
) => Promise<{ readonly code: number | null; readonly stdout: string }>;

const VERSION_TIMEOUT_MS = 2_000;

export function engineRunner(env: NodeJS.ProcessEnv): Runner {
  return (bin, args) => runCommand(bin, args, env);
}

const defaultRunner: Runner = (bin, args) => runCommand(bin, args, undefined);

function runCommand(
  bin: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv | undefined,
): Promise<{ readonly code: number | null; readonly stdout: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { readonly code: number | null; readonly stdout: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "ignore"], ...(env === undefined ? {} : { env }) });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ code: null, stdout: "" });
    }, VERSION_TIMEOUT_MS);
    let stdout = "";
    const stream = child.stdout;
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", () => {
      finish({ code: null, stdout: "" });
    });
    child.on("close", (code) => {
      finish({ code, stdout });
    });
  });
}

export function engineModes(engine: WorkerEngine): readonly PermissionMode[] {
  return PERMISSION_MODES.filter((mode) => engine.modes[mode] !== undefined);
}

export function launchArgs(engine: WorkerEngine, mode: PermissionMode): readonly string[] | null {
  const args = engine.modes[mode];
  return args === undefined ? null : args;
}

export function engineCapabilities(
  engine: WorkerEngine,
): readonly ("steer" | "stop" | "rerun" | "terminal" | "transcript")[] {
  if (engine.transcript === "none") return ["steer", "stop", "rerun", "terminal"];
  if (engine.transcript === "live") return ["steer", "stop", "rerun", "transcript"];
  return ["steer", "stop", "rerun", "terminal", "transcript"];
}

export function parseVersion(stdout: string): string | null {
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    return trimmed.slice(0, 80);
  }
  return null;
}

export async function detectEngine(
  engine: WorkerEngine,
  run: Runner = defaultRunner,
): Promise<{ readonly installed: boolean; readonly version: string | null }> {
  const result = await run(engine.bin, engine.versionArgs);
  if (result.code !== 0) return { installed: false, version: null };
  const version = parseVersion(result.stdout);
  if (version === null) return { installed: false, version: null };
  return { installed: true, version };
}

export async function readSignIn(
  engine: WorkerEngine,
  run: Runner = defaultRunner,
): Promise<"signed-in" | "signed-out" | "unknown"> {
  const args = engine.signInArgs;
  if (args === null) return "unknown";
  const result = await run(engine.bin, args);
  if (result.code === null) return "unknown";
  return result.code === 0 ? "signed-in" : "signed-out";
}
