/**
 * One permission decision for every tool call. First match wins.
 * Task C5 passes `send` and `irreversible`. Task 1.5 passes `settingsChange`.
 */

import { commandSegments } from "./segments.js";

export const EFFECTS = ["read", "write", "command", "send", "irreversible"] as const;
export type Effect = (typeof EFFECTS)[number];

export type Decision = "allow" | "deny" | "ask";

export const RESOLVED_MODES = ["read-only", "guarded", "workspace", "full"] as const;
export type ResolvedMode = (typeof RESOLVED_MODES)[number];

export interface DecideRequest {
  readonly tool: string;
  readonly effect: Effect;
  /** True when every path this call writes is inside the bot folder or the working folder. Ignored for reads. */
  readonly contained: boolean;
  readonly command: string | null;
  /** Publish, or a delete whose path is outside the bot folder. Not a message to other people. */
  readonly alwaysAsk: boolean;
  /** A settings change that alters who can act. The runner passes false until task 1.5. */
  readonly settingsChange: boolean;
  /** Task C5 sets this from the short review. null means the review has not cleared the call. */
  readonly review: "cleared" | "not-cleared" | null;
}

export interface DecideBot {
  readonly allowlist: readonly string[];
  readonly orchestrator: boolean;
}

/** Conversation, then bot, then account, then guarded. */
export function resolveMode(input: {
  readonly conversation: ResolvedMode | null;
  readonly bot: ResolvedMode | null;
  readonly account: ResolvedMode | null;
}): ResolvedMode {
  return input.conversation ?? input.bot ?? input.account ?? "guarded";
}

export function decide(mode: ResolvedMode, request: DecideRequest, bot: DecideBot): Decision {
  if (request.settingsChange && !bot.orchestrator) return "deny";
  if (request.settingsChange) return "ask";
  if (request.effect === "send") return "ask";
  if (request.alwaysAsk && mode !== "full") return "ask";
  switch (request.effect) {
    case "read":
      return "allow";
    case "write":
      return decideWrite(mode, request.contained);
    case "command":
      return decideCommand(mode, request.command, request.review, bot.allowlist);
    case "irreversible":
      return decideIrreversible(mode, request.review);
    default:
      return unreachable(request.effect);
  }
}

function decideWrite(mode: ResolvedMode, inside: boolean): Decision {
  switch (mode) {
    case "read-only":
      return "deny";
    case "full":
      return "allow";
    case "guarded":
    case "workspace":
      return inside ? "allow" : "deny";
    default:
      return unreachable(mode);
  }
}

function decideCommand(
  mode: ResolvedMode,
  command: string | null,
  review: DecideRequest["review"],
  allowlist: readonly string[],
): Decision {
  switch (mode) {
    case "read-only":
      return "deny";
    case "full":
      return "allow";
    case "guarded":
      return matchesAllowlist(command, allowlist) ? "allow" : "ask";
    case "workspace":
      return review === "cleared" ? "allow" : "ask";
    default:
      return unreachable(mode);
  }
}

function decideIrreversible(mode: ResolvedMode, review: DecideRequest["review"]): Decision {
  switch (mode) {
    case "read-only":
      return "deny";
    case "full":
      return review === "cleared" ? "allow" : "ask";
    case "guarded":
    case "workspace":
      return "ask";
    default:
      return unreachable(mode);
  }
}

/**
 * `npm test` matches `npm test --watch`, not `npm testing` or `npm publish`.
 * A pipe, redirect, or other segment break is a different command, so it does not match.
 */
function matchesAllowlist(command: string | null, allowlist: readonly string[]): boolean {
  if (command === null) return false;
  if (commandSegments(command).length !== 1) return false;
  const trimmed = command.trim();
  for (const entry of allowlist) {
    const prefix = entry.trim();
    if (prefix.length === 0) continue;
    if (trimmed === prefix) return true;
    if (!trimmed.startsWith(prefix)) continue;
    const next = trimmed.charAt(prefix.length);
    if (next !== "" && !/\s/u.test(next)) continue;
    return true;
  }
  return false;
}

function unreachable(value: never): never {
  throw new Error(`unhandled decision ${String(value)}`);
}
