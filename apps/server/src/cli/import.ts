import { join } from "node:path";
import { UsageError } from "../daemon/errors.js";
import type { CliResult } from "./run.js";

export interface ImportArgs {
  readonly from?: string;
  readonly dryRun: boolean;
}

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  if (argv[0] !== "openclaw") throw new UsageError("usage: maru import openclaw [--from <dir>] [--dry-run]");
  let from: string | undefined;
  let dryRun = false;
  for (let index = 1; index < argv.length; index += 1) {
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
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    throw new UsageError(`unexpected argument ${token}`);
  }
  return from === undefined ? { dryRun } : { from, dryRun };
}

export async function runImportCommand(
  args: ImportArgs,
  dataDir: string,
  home: string,
  now: string,
  env: NodeJS.ProcessEnv = process.env,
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
