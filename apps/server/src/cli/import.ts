import { join } from "node:path";
import type { ImportSourceName, Params } from "@chaeyn/maru-protocol";
import { dataPaths } from "../daemon/paths.js";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import { deviceIdFor } from "./device-ref.js";
import type { CliResult } from "./run.js";

const IMPORT_TIMEOUT_MS = 600_000;

const OPENCLAW_USAGE = "usage: maru import openclaw [--from <dir>] [--dry-run]";
const GROK_USAGE = "usage: maru import grok-bot [--from <dir>] [--export <dir>] [--device <name>] [--dry-run]";

export type ImportArgs =
  | { readonly source: "openclaw"; readonly from?: string; readonly dryRun: boolean }
  | {
      readonly source: "claude-code" | "codex";
      readonly bot: string;
      readonly device?: string;
      readonly from?: string;
      readonly dryRun: boolean;
    }
  | {
      readonly source: "grok-bot";
      readonly device?: string;
      readonly from?: string;
      readonly exportDir?: string;
      readonly dryRun: boolean;
    };

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  const source = argv[0];
  if (source === undefined) throw new UsageError(OPENCLAW_USAGE);
  if (source === "openclaw") return { source, ...parseOpenClaw(argv.slice(1)) };
  if (source === "claude-code" || source === "codex") return parseSession(source, argv.slice(1));
  if (source === "grok-bot") return parseGrok(argv.slice(1));
  if (source.startsWith("-")) throw new UsageError(`unknown option ${source}`);
  throw new UsageError(`unknown import source ${source}`);
}

export async function runImportCommand(
  args: ImportArgs,
  dataDir: string,
  home: string,
  now: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CliResult> {
  if (args.source === "openclaw") return runOpenClaw(args, dataDir, home, now, env);
  const socketPath = dataPaths(dataDir).socketPath;
  const device = args.device === undefined ? undefined : await deviceIdFor(socketPath, env, args.device);
  const result = await callMethod(socketPath, "import.run", agentParams(args, device), IMPORT_TIMEOUT_MS, env);
  const report = result.report.endsWith("\n") ? result.report : `${result.report}\n`;
  return { exitCode: 0, stdout: report, stderr: "" };
}

function parseOpenClaw(argv: readonly string[]): { readonly from?: string; readonly dryRun: boolean } {
  let from: string | undefined;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (token === "--from" || token.startsWith("--from=")) {
      const read = readOption(argv, index, "--from");
      from = read.value;
      index = read.index;
      continue;
    }
    if (token === "--bot" || token.startsWith("--bot=") || token === "--device" || token.startsWith("--device=") || token === "--export" || token.startsWith("--export=")) {
      throw new UsageError(OPENCLAW_USAGE);
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    throw new UsageError(`unexpected argument ${token}`);
  }
  return from === undefined ? { dryRun } : { from, dryRun };
}

function parseSession(source: "claude-code" | "codex", argv: readonly string[]): ImportArgs {
  const usage = sessionUsage(source);
  let bot: string | undefined;
  let device: string | undefined;
  let from: string | undefined;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (token === "--bot" || token.startsWith("--bot=")) {
      const read = readOption(argv, index, "--bot");
      bot = read.value;
      index = read.index;
      continue;
    }
    if (token === "--device" || token.startsWith("--device=")) {
      const read = readOption(argv, index, "--device");
      device = read.value;
      index = read.index;
      continue;
    }
    if (token === "--from" || token.startsWith("--from=")) {
      const read = readOption(argv, index, "--from");
      from = read.value;
      index = read.index;
      continue;
    }
    if (token === "--export" || token.startsWith("--export=")) throw new UsageError(`${usage}\nimport ${source} does not take --export`);
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    throw new UsageError(`unexpected argument ${token}`);
  }
  if (bot === undefined) throw new UsageError(usage);
  return { source, bot, dryRun, ...(device === undefined ? {} : { device }), ...(from === undefined ? {} : { from }) };
}

function parseGrok(argv: readonly string[]): ImportArgs {
  let device: string | undefined;
  let from: string | undefined;
  let exportDir: string | undefined;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (token === "--bot" || token.startsWith("--bot=")) throw new UsageError(`${GROK_USAGE}\nimport grok-bot does not take --bot`);
    if (token === "--device" || token.startsWith("--device=")) {
      const read = readOption(argv, index, "--device");
      device = read.value;
      index = read.index;
      continue;
    }
    if (token === "--from" || token.startsWith("--from=")) {
      const read = readOption(argv, index, "--from");
      from = read.value;
      index = read.index;
      continue;
    }
    if (token === "--export" || token.startsWith("--export=")) {
      const read = readOption(argv, index, "--export");
      exportDir = read.value;
      index = read.index;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    throw new UsageError(`unexpected argument ${token}`);
  }
  return {
    source: "grok-bot",
    dryRun,
    ...(device === undefined ? {} : { device }),
    ...(from === undefined ? {} : { from }),
    ...(exportDir === undefined ? {} : { exportDir }),
  };
}

function agentParams(args: Exclude<ImportArgs, { source: "openclaw" }>, device: string | undefined): Params<"import.run"> {
  const source: ImportSourceName = args.source;
  const bot = "bot" in args ? args.bot : undefined;
  const from = args.from;
  const exportDir = "exportDir" in args ? args.exportDir : undefined;
  return {
    source,
    ...(args.dryRun ? { dryRun: true } : {}),
    ...(bot === undefined ? {} : { bot }),
    ...(device === undefined ? {} : { device }),
    ...(from === undefined ? {} : { from }),
    ...(exportDir === undefined ? {} : { export: exportDir }),
  };
}

async function runOpenClaw(
  args: Extract<ImportArgs, { source: "openclaw" }>,
  dataDir: string,
  home: string,
  now: string,
  env: NodeJS.ProcessEnv,
): Promise<CliResult> {
  const configured = env.OPENCLAW_STATE_DIR;
  const fromEnv = typeof configured === "string" && configured.length > 0 ? configured : undefined;
  const { runImport } = await import("../import/run.js");
  const report = await runImport({
    stateDir: args.from ?? fromEnv ?? join(home, ".openclaw"),
    dataDir,
    now,
    dryRun: args.dryRun,
    home,
  });
  return { exitCode: 0, stdout: report, stderr: "" };
}

function sessionUsage(source: string): string {
  return `usage: maru import ${source} --bot <id> [--device <name>] [--from <dir>] [--dry-run]`;
}

function readOption(
  argv: readonly string[],
  index: number,
  flag: string,
): { readonly value: string; readonly index: number } {
  const token = argv[index];
  if (token === undefined) throw new UsageError(`missing value for ${flag}`);
  const prefix = `${flag}=`;
  if (token.startsWith(prefix)) {
    const value = token.slice(prefix.length);
    if (value.length === 0) throw new UsageError(`missing value for ${flag}`);
    return { value, index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) throw new UsageError(`missing value for ${flag}`);
  return { value: next, index: index + 1 };
}
