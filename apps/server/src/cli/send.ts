import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { TURN_TOKEN_ENV } from "../approvals/constants.js";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import type { CliResult } from "./run.js";

export type SendPost = "message" | "progress" | "file" | "quiet";

export interface SendArgs {
  readonly text: string;
  readonly post: SendPost;
  readonly file?: string;
}

export const SEND_USAGE = `  send [--file <path>] [--progress | --quiet] [text]
                                       post into the bot's own conversation
`;

export function parseSendArgs(argv: readonly string[]): SendArgs {
  let file: string | undefined;
  let progress = false;
  let quiet = false;
  const words: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--progress") {
      progress = true;
      continue;
    }
    if (token === "--quiet") {
      quiet = true;
      continue;
    }
    if (token === "--file" || token.startsWith("--file=")) {
      const value = token === "--file" ? argv[index + 1] : token.slice("--file=".length);
      if (token === "--file") index += 1;
      if (value === undefined || value.length === 0 || value.startsWith("-")) {
        throw new UsageError("usage: maru send --file <path>");
      }
      if (file !== undefined) throw new UsageError("--file was given twice");
      file = value;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    words.push(token);
  }
  if (progress && quiet) throw new UsageError("--progress and --quiet cannot be combined");
  if (file !== undefined && quiet) throw new UsageError("--file cannot be combined with --quiet");
  if (file !== undefined && progress) throw new UsageError("--file cannot be combined with --progress");
  const text = words.join(" ");
  if (quiet) return { text, post: "quiet" };
  if (file !== undefined) return { text: text.length > 0 ? text : file, post: "file", file };
  if (text.length === 0) throw new UsageError("usage: maru send [--file <path>] [--progress | --quiet] <text>");
  return { text, post: progress ? "progress" : "message" };
}

export async function runSend(
  args: SendArgs,
  socketPath: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<CliResult> {
  const token = env[TURN_TOKEN_ENV];
  if (typeof token !== "string" || token.length === 0) {
    return { exitCode: 1, stdout: "", stderr: "maru: maru send runs inside a bot turn\n" };
  }
  const result = await callMethod(
    socketPath,
    "conversation.post",
    {
      id: randomUUID(),
      text: args.text,
      key: randomUUID(),
      post: args.post,
      ...(args.file === undefined ? {} : { file: resolve(cwd, args.file) }),
    },
    undefined,
    env,
  );
  if (result.message === null) return { exitCode: 0, stdout: "", stderr: "" };
  return { exitCode: 0, stdout: `${result.message}\n`, stderr: "" };
}
