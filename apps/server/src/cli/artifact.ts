import type { ArtifactListEntry } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import type { CliResult, RunOptions } from "./run.js";

export type ArtifactArgs = {
  readonly action: "ls";
  readonly conversation?: string;
  readonly bot?: string;
};

export const ARTIFACT_USAGE = `  artifact ls [--conversation <id>] [--bot <id>]  list artifacts, newest first
`;

export function parseArtifactArgs(argv: readonly string[]): ArtifactArgs {
  const [first, ...rest] = argv;
  if (first !== "ls") throw new UsageError("usage: maru artifact ls [--conversation <id>] [--bot <id>]");
  let conversation: string | undefined;
  let bot: string | undefined;
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token === undefined) break;
    const named = readFlag(token);
    if (named === null) throw new UsageError(`unknown option ${token}`);
    const inline = token.includes("=") ? token.slice(token.indexOf("=") + 1) : undefined;
    const value = inline ?? rest[index + 1];
    if (value === undefined || value.length === 0 || (!token.includes("=") && value.startsWith("-"))) {
      throw new UsageError(`${named} needs a value`);
    }
    if (inline === undefined) index += 1;
    if (named === "--conversation") {
      if (conversation !== undefined) throw new UsageError("--conversation was given twice");
      conversation = value;
    } else {
      if (bot !== undefined) throw new UsageError("--bot was given twice");
      bot = value;
    }
  }
  return {
    action: "ls",
    ...(conversation === undefined ? {} : { conversation }),
    ...(bot === undefined ? {} : { bot }),
  };
}

function readFlag(token: string): "--conversation" | "--bot" | null {
  if (token === "--conversation" || token.startsWith("--conversation=")) return "--conversation";
  if (token === "--bot" || token.startsWith("--bot=")) return "--bot";
  return null;
}

export function formatArtifacts(artifacts: readonly ArtifactListEntry[]): string {
  if (artifacts.length === 0) return "no artifacts\n";
  return artifacts.map((entry) => `${fields(entry).join("  ")}\n`).join("");
}

function fields(entry: ArtifactListEntry): readonly string[] {
  const sender = entry.sender.kind === "user" ? "user" : `bot ${entry.sender.id}`;
  return [entry.name, entry.type, String(entry.size), entry.conversation, entry.message, sender, entry.time].map(oneLine);
}

function oneLine(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ");
}

export async function runArtifact(args: ArtifactArgs, socketPath: string, options: RunOptions): Promise<CliResult> {
  const listed = await callMethod(
    socketPath,
    "artifact.list",
    {
      ...(args.conversation === undefined ? {} : { conversationId: args.conversation }),
      ...(args.bot === undefined ? {} : { botId: args.bot }),
    },
    undefined,
    options.env,
  );
  return { exitCode: 0, stdout: formatArtifacts(listed.artifacts), stderr: "" };
}
