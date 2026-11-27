import { handoffBrief, handoffLink, parse, type HandoffBrief, type HandoffLink } from "@chaeyn/maru-protocol";

export type { HandoffBrief, HandoffLink };

const REASON_LIMIT = 300;

export interface MentionedBot {
  readonly id: string;
  readonly name: string;
}

/** A stored direct-chat handoff row, or null when the value is a relay record or absent. */
export function readHandoffBrief(value: unknown): HandoffBrief | null {
  if (value === undefined || value === null) return null;
  const parsed = parse(handoffBrief, value);
  return parsed.ok ? parsed.value : null;
}

/** A stored reply-card link, or null when the value is absent or not a link. */
export function readHandoffLink(value: unknown): HandoffLink | null {
  if (value === undefined || value === null) return null;
  const parsed = parse(handoffLink, value);
  return parsed.ok ? parsed.value : null;
}

/** The `mentioned` list stored on a direct-chat user message. Bad entries are dropped. */
export function readMentioned(value: unknown): MentionedBot[] {
  if (!Array.isArray(value)) return [];
  const found: MentionedBot[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const { id, name } = item as Record<string, unknown>;
    if (typeof id !== "string" || id.length === 0) continue;
    found.push({ id, name: typeof name === "string" && name.length > 0 ? name : id });
  }
  return found;
}

/** Asks the current bot to decide, per mentioned bot, whether the message is work for it. */
export function handoffCue(mentioned: readonly MentionedBot[]): string {
  const list = mentioned.map((bot) => `${bot.name} (${bot.id})`).join(", ");
  return [
    `The user mentioned ${list}. Nothing has been sent to them.`,
    "For each one, decide whether this message is work for that bot.",
    "If it is, write a brief and hand off with maru bot message --handoff <bot> <brief>: the task, the decisions already made, links and issue numbers, and what to send back.",
    "If the mention is only a reference (how you should work, or who gets the work later), do not hand off. You may give a one-line reason with maru bot message --no-handoff <bot> <reason>.",
    "Hand off at most once per bot. A mention of you, or of a bot that is not in that list, is ordinary text.",
  ].join(" ");
}

/** The muted note shown when the bot did not hand off. */
export function skippedText(name: string, reason: string | null): string {
  const line = reason === null ? "" : reason.replace(/\s+/g, " ").trim();
  if (line.length === 0) return `Not handed off to ${name}`;
  const clipped = line.length <= REASON_LIMIT ? line : `${line.slice(0, REASON_LIMIT - 1)}…`;
  return `Not handed off to ${name}: ${clipped}`;
}
