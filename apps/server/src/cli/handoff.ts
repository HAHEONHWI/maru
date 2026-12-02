import { randomUUID } from "node:crypto";
import type { HandoffRoute } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import type { CliResult, RunOptions } from "./run.js";

export type HandoffArgs =
  | { readonly action: "hand" | "keep"; readonly message: string }
  | { readonly action: "undo"; readonly message: string; readonly bot: string };

export const HANDOFF_USAGE = `  handoff hand|keep <message>          answer a hand-off card for a message (spec 0055)
  handoff undo <message> <bot>         take back a message handed to that bot
`;

export function parseHandoffArgs(argv: readonly string[]): HandoffArgs {
  const [action, message, bot, ...extra] = argv;
  if ((action === "hand" || action === "keep") && message !== undefined && bot === undefined && !message.startsWith("-")) {
    return { action, message };
  }
  if (action === "undo" && message !== undefined && bot !== undefined && extra.length === 0 && !message.startsWith("-") && !bot.startsWith("-")) {
    return { action, message, bot };
  }
  throw new UsageError("usage: maru handoff hand|keep <message> or maru handoff undo <message> <bot>");
}

export async function runHandoff(args: HandoffArgs, socketPath: string, options: RunOptions): Promise<CliResult> {
  const result =
    args.action === "undo"
      ? await callMethod(socketPath, "handoff.undo", { message: args.message, bot: args.bot, key: randomUUID() }, undefined, options.env)
      : await callMethod(socketPath, "handoff.answer", { message: args.message, choice: args.action, key: randomUUID() }, undefined, options.env);
  return { exitCode: 0, stdout: formatRoute(result.route), stderr: "" };
}

function formatRoute(route: HandoffRoute): string {
  return route.parts.map((part) => `${part.bot}  ${part.state}  ${part.topic}\n`).join("");
}
