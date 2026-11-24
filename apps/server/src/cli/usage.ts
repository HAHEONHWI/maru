import type { Result, UsageLimit } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { READ_TIMEOUT_MS } from "../usage/read.js";
import { callMethod } from "./client.js";

/** Longer than one agent CLI read. The default RPC wait is 2 seconds, which returns no usage. */
export const USAGE_CALL_TIMEOUT_MS = READ_TIMEOUT_MS + 15_000;

export const USAGE_COMMAND_USAGE = "  usage [--refresh]                    print each agent's plan usage, one line per limit\n";

export type UsageCommand = { readonly command: "usage"; readonly refresh: boolean };

export function parseUsageCommand(argv: readonly string[]): UsageCommand {
  if (argv.length === 0) return { command: "usage", refresh: false };
  if (argv.length === 1 && argv[0] === "--refresh") return { command: "usage", refresh: true };
  throw new UsageError("usage: maru usage [--refresh]");
}

export async function runUsage(refresh: boolean, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  return formatUsage(
    await callMethod(socketPath, "usage.list", refresh ? { refresh: true } : {}, USAGE_CALL_TIMEOUT_MS, env),
  );
}

/** One line per limit, and one `unknown` line for an agent that reported none. */
export function formatUsage(result: Result<"usage.list">): string {
  const lines = result.agents.flatMap((agent) => {
    const plan = agent.plan === null ? "" : `  ${agent.plan}`;
    if (agent.unknown !== null || agent.limits.length === 0) {
      return [`${agent.agent}${plan}  unknown  ${agent.unknown ?? "No usage reported"}`];
    }
    return agent.limits.map((limit) => `${agent.agent}${plan}  ${limitPhrase(limit)}`);
  });
  return `${lines.join("\n")}\nchecked ${result.checkedAt}\n`;
}

function limitPhrase(limit: UsageLimit): string {
  const window = limit.window === null ? "" : `  ${windowPhrase(limit.window)}`;
  const reset = limit.resetsAt === null ? "" : `  resets ${limit.resetsAt}`;
  return `${limit.name}${window}  ${String(Math.round(limit.usedPercent))}%${reset}`;
}

function windowPhrase(minutes: number): string {
  if (minutes % 10_080 === 0) return minutes === 10_080 ? "weekly" : `${String(minutes / 10_080)}-week`;
  if (minutes % 1_440 === 0) return minutes === 1_440 ? "daily" : `${String(minutes / 1_440)}-day`;
  if (minutes % 60 === 0) return `${String(minutes / 60)}-hour`;
  return `${String(minutes)}-minute`;
}
