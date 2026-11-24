import { randomUUID } from "node:crypto";
import type { RunRequest } from "@chaeyn/maru-protocol";
import { TURN_TOKEN_ENV } from "../approvals/constants.js";
import { NEEDS_RUN, RunCommandError, prepareRun } from "../conversations/run-command.js";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import type { CliResult } from "./run.js";

export function isRunRequest(args: { readonly question?: string; readonly command?: string }): args is RunRequest {
  return typeof args.command === "string";
}

/** `maru ask --run "<command>" "<why>"`. The command is one argv token, quotes included. */
export function parseRunAsk(argv: readonly string[]): RunRequest {
  if (argv.some((token) => token === "--option" || token.startsWith("--option="))) {
    throw new UsageError("maru ask --run cannot be combined with --option");
  }
  let command: string | undefined;
  const words: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--run" || token.startsWith("--run=")) {
      if (command !== undefined) throw new UsageError("maru ask --run was given twice");
      const inline = token.startsWith("--run=");
      const value = inline ? token.slice("--run=".length) : argv[index + 1];
      if (!inline) index += 1;
      if (value === undefined || value.length === 0) throw new UsageError(NEEDS_RUN);
      command = value;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    words.push(token);
  }
  if (command === undefined) throw new UsageError(NEEDS_RUN);
  try {
    return prepareRun(command, words.join(" "));
  } catch (error) {
    if (error instanceof RunCommandError) throw new UsageError(error.message);
    throw error;
  }
}

export async function runAskRun(args: RunRequest, socketPath: string, env: NodeJS.ProcessEnv): Promise<CliResult> {
  const token = env[TURN_TOKEN_ENV];
  if (typeof token !== "string" || token.length === 0) {
    return { exitCode: 1, stdout: "", stderr: "maru: maru ask runs inside a bot turn\n" };
  }
  await callMethod(
    socketPath,
    "conversation.post",
    { id: randomUUID(), text: "", key: randomUUID(), post: "run", run: { command: args.command, reason: args.reason } },
    undefined,
    env,
  );
  return {
    exitCode: 0,
    stdout: "Posted. The person runs it; the output arrives as their next message. End this turn now.\n",
    stderr: "",
  };
}
