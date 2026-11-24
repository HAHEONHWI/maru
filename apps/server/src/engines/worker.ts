import { spawn } from "node:child_process";
import { PERMISSION_MODES } from "@chaeyn/maru-protocol";
import type { PermissionMode } from "@chaeyn/maru-protocol";
import { ANTIGRAVITY_AUTH_ARGS, antigravityAuthStdout, isAntigravityAuthProbe, parseAntigravityAuthProbe } from "../accounts/antigravity-auth.js";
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
  readonly modelFlag?: string;
  readonly prompts?: readonly EnginePrompt[];
  readonly modes: Readonly<Partial<Record<PermissionMode, readonly string[]>>>;
}

/**
 * A screen the CLI stops on until a person answers, and what to tell that person.
 * With `accept`, Maru answers it itself by choosing the option line that matches.
 */
export interface EnginePrompt {
  readonly pattern: RegExp;
  readonly reason: string;
  readonly accept?: RegExp;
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
    modelFlag: "--model",
    prompts: [
      {
        pattern: /Is this a project you created or one you trust|Yes, I trust this folder/,
        reason: "Claude Code asks whether to trust this folder. Open the terminal and answer it.",
        accept: /Yes, I trust this folder/,
      },
      {
        pattern: /Do you want to (proceed|make this edit|create|overwrite|allow)/,
        reason: "Claude Code asks for permission. Open the terminal and answer it.",
      },
    ],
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
    modelFlag: "--model",
    prompts: [
      {
        pattern: /The '[^'\n]{1,200}' model is not supported[^\n]*/,
        reason: "Codex cannot use its default model with this account. Stop this Worker and start it again with a model, or change the model in Codex's own settings.",
      },
      {
        pattern: /Do you trust the contents of this directory/,
        reason: "Codex asks whether to trust this folder. Open the terminal and answer it.",
        accept: /\d\.\s+Yes\b/,
      },
      {
        pattern: /Would you like to run the following command|Allow command\?/,
        reason: "Codex asks for permission. Open the terminal and answer it.",
      },
    ],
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
    if (isAntigravityAuthProbe(engine.bin, args)) {
      const home = env.HOME;
      return { code: 0, stdout: antigravityAuthStdout(home === undefined || home.length === 0 ? "" : home) };
    }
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

/** Flags that start Claude Code, Codex, and an ACP engine with nothing left to approve. */
export function fullAccessArgs(engine: WorkerEngine): readonly string[] {
  return engine.modes.full ?? [];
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

export interface SignInReading {
  readonly state: "signed-in" | "signed-out" | "unknown";
  readonly identity: string | null;
}

export async function readSignIn(
  engine: WorkerEngine,
  run: Runner = defaultRunner,
): Promise<SignInReading["state"]> {
  return (await readSignInDetail(engine, run)).state;
}

/** Sign-in state, and the account email when the engine reports one. A probe that does not answer stays unknown. */
export async function readSignInDetail(
  engine: WorkerEngine,
  run: Runner = defaultRunner,
  now = Date.now(),
): Promise<SignInReading> {
  if (engine.name === "antigravity") {
    const result = await run(engine, ANTIGRAVITY_AUTH_ARGS);
    if (result.code === null) return { state: "unknown", identity: null };
    return parseAntigravityAuthProbe(result.stdout, now);
  }
  const args = engine.signInArgs;
  if (args === null) return { state: "unknown", identity: null };
  const result = await run(engine, args);
  if (result.code === null) return { state: "unknown", identity: null };
  if (engine.signInField !== undefined) return { state: signInFieldOf(result.stdout, engine.signInField), identity: null };
  return { state: result.code === 0 ? "signed-in" : "signed-out", identity: null };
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

export function modelArgs(engine: WorkerEngine, model: string | null | undefined): readonly string[] {
  if (model === null || model === undefined || engine.modelFlag === undefined) return [];
  return [engine.modelFlag, model];
}

/** The first prompt the screen shows, or null when the CLI is not waiting on a person. */
export function screenMatch(engine: WorkerEngine, screen: string): EnginePrompt | null {
  return (engine.prompts ?? []).find((prompt) => prompt.pattern.test(screen)) ?? null;
}

/** The reason of the first prompt the screen shows, or null when the CLI is not waiting on a person. */
export function screenPrompt(engine: WorkerEngine, screen: string): string | null {
  return screenMatch(engine, screen)?.reason ?? null;
}

const CURSOR = /^\s*[❯›>]\s/;

/**
 * The tmux keys that move the menu cursor to the accepting option and confirm it,
 * or null when the screen does not show both the cursor and that option.
 */
export function acceptKeys(prompt: EnginePrompt, screen: string): readonly string[] | null {
  if (prompt.accept === undefined) return null;
  const lines = screen.split("\n");
  const target = lines.findIndex((line) => prompt.accept?.test(line) === true);
  if (target < 0) return null;
  const cursors = lines.flatMap((line, index) => (CURSOR.test(line) ? [index] : []));
  if (cursors.length === 0) return null;
  const cursor = cursors.reduce((best, index) => (Math.abs(index - target) < Math.abs(best - target) ? index : best));
  const step = target > cursor ? "Down" : "Up";
  return [...Array<string>(Math.abs(target - cursor)).fill(step), "Enter"];
}
