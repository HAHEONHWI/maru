import { randomUUID } from "node:crypto";
import { TURN_TOKEN_ENV } from "../approvals/constants.js";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import type { CliResult } from "./run.js";

export interface ReactArgs {
  readonly message: string;
  readonly emoji: string;
}

export const REACT_USAGE = `  react <message> <emoji>             add or remove a reaction
`;

export function parseReactArgs(argv: readonly string[]): ReactArgs {
  const message = argv[0];
  const emoji = argv[1];
  if (argv.length !== 2 || message === undefined || emoji === undefined || message.length === 0 || emoji.length === 0) {
    throw new UsageError("usage: maru react <message> <emoji>");
  }
  return { message, emoji };
}

export async function runReact(args: ReactArgs, socketPath: string, env: NodeJS.ProcessEnv): Promise<CliResult> {
  const token = env[TURN_TOKEN_ENV];
  if (typeof token !== "string" || token.length === 0) {
    return { exitCode: 1, stdout: "", stderr: "maru: maru react runs inside a bot turn\n" };
  }
  await callMethod(
    socketPath,
    "message.react",
    { message: args.message, emoji: args.emoji, key: randomUUID() },
    undefined,
    env,
  );
  return { exitCode: 0, stdout: "", stderr: "" };
}
