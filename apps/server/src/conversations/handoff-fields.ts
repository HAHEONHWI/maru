import { handoffBrief, handoffLink, parse, type HandoffBrief, type HandoffLink } from "@chaeyn/maru-protocol";

export type { HandoffBrief, HandoffLink };

const CONTEXT_LIMIT = 8;
const LINE_LIMIT = 500;
const LINK_LIMIT = 8;
const DECISION_LIMIT = 8;
const BRIEF_LIMIT = 12_000;

const URL_PATTERN = /https?:\/\/[^\s<>)\]]+/gi;

export interface BriefLine {
  readonly role: "user" | "assistant";
  readonly text: string;
}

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

/**
 * One brief for one mentioned bot. `prior` is earlier user and assistant lines in
 * this chat, oldest first, and does not include the message being handed off.
 */
export function buildBrief(userText: string, prior: readonly BriefLine[]): string {
  const request = userText.trim();
  const context = prior.slice(-CONTEXT_LIMIT).map((line) => `${line.role}: ${clip(line.text.trim(), LINE_LIMIT)}`);
  const pool = [request, ...context];
  const links = unique(pool.flatMap(urlsOf)).slice(0, LINK_LIMIT);
  const decisions = unique(pool.flatMap(decisionLines)).slice(0, DECISION_LIMIT);
  const body = [
    "What to do:",
    request.length > 0 ? request : "none",
    "",
    "Context:",
    context.length > 0 ? context.join("\n") : "none",
    "",
    "Links:",
    links.length > 0 ? links.join("\n") : "none",
    "",
    "Decisions:",
    decisions.length > 0 ? decisions.join("\n") : "none",
  ].join("\n");
  return clip(body, BRIEF_LIMIT);
}

/** Tells the current bot that the briefs were already sent. */
export function handoffCue(mentioned: readonly MentionedBot[]): string {
  const list = mentioned.map((bot) => `${bot.name} (${bot.id})`).join(", ");
  return [
    "The user mentioned other bots. Hand off to each one. A brief was already sent with maru bot message.",
    `Mentioned: ${list}.`,
    "Do not send those bots another message for this request. A mention of you, or of a bot that is not in that list, is ordinary text.",
  ].join(" ");
}

function urlsOf(value: string): string[] {
  const found: string[] = [];
  for (const match of value.matchAll(URL_PATTERN)) {
    const trimmed = match[0].replace(/[.,;:]+$/g, "");
    if (trimmed.length > 0) found.push(trimmed);
  }
  return found;
}

function decisionLines(value: string): string[] {
  const found: string[] = [];
  for (const line of value.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (/^Decision:/.test(trimmed) || /decided/i.test(trimmed)) found.push(clip(trimmed, LINE_LIMIT));
  }
  return found;
}

function unique(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function clip(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit - 1)}…`;
}
