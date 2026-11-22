import { spawn } from "node:child_process";
import { PERMISSION_MODES } from "@chaeyn/maru-protocol";
import type { PermissionMode } from "@chaeyn/maru-protocol";
import { field } from "../providers/agent/jsonrpc.js";
import { acpEngine } from "./acp.js";
import { ACP_ENGINES, ACP_ENGINE_NAMES, type AcpEngineName } from "./acp-engines.js";
import { resolveEngine, withBinDir, type EngineBinary } from "./resolve.js";

export const WORKER_ENGINES = ["claude", "codex", ...ACP_ENGINE_NAMES] as const;

export type WorkerEngineName = (typeof WORKER_ENGINES)[number];

export interface WorkerEngine extends EngineBinary {
  readonly name: string;
  readonly label: string;
  readonly bin: string;
  readonly installDirs: readonly string[];
  readonly versionArgs: readonly string[];
  readonly signInArgs: readonly string[] | null;
  readonly signInField?: string;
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
    installDirs: ["~/.claude/local"],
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
    installDirs: [],
    versionArgs: ["--version"],
    signInArgs: ["login", "status"],
    transcript: "jsonl",
    modes: {
      "read-only": ["--sandbox", "read-only"],
      workspace: ["--sandbox", "workspace-write"],
      full: ["--dangerously-bypass-approvals-and-sandbox"],
    },
  },
};

export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly checked?: readonly string[];
}

export type Runner = (engine: EngineBinary, args: readonly string[]) => Promise<RunResult>;

const VERSION_TIMEOUT_MS = 2_000;

export function engineRunner(env: NodeJS.ProcessEnv): Runner {
  return async (engine, args) => {
    const located = await resolveEngine(engine, env);
    if (!located.found) return { code: null, stdout: "", checked: located.checked };
    return runCommand(located.path, args, withBinDir(env, located.path));
  };
}

const defaultRunner: Runner = (engine, args) => engineRunner(process.env)(engine, args);

function runCommand(
  bin: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<RunResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: RunResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "ignore"], env });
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

export interface EngineDetection {
  readonly installed: boolean;
  readonly version: string | null;
  readonly checked?: readonly string[];
}

export async function detectEngine(engine: WorkerEngine, run: Runner = defaultRunner): Promise<EngineDetection> {
  const result = await run(engine, engine.versionArgs);
  if (result.checked !== undefined) return { installed: false, version: null, checked: result.checked };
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
  const result = await run(engine, args);
  if (result.code === null) return "unknown";
  if (engine.signInField !== undefined) return signInFieldOf(result.stdout, engine.signInField);
  return result.code === 0 ? "signed-in" : "signed-out";
}

export function signInFieldOf(stdout: string, name: string): "signed-in" | "signed-out" | "unknown" {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return "unknown";
  }
  const value = field(parsed, name);
  if (value === true) return "signed-in";
  if (value === false) return "signed-out";
  return "unknown";
}
