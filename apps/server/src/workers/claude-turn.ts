import type { Worker } from "@chaeyn/maru-protocol";
import type { RunFact } from "./status.js";

export type ClaudeScreen = "working" | "idle" | "unknown";

export type TurnSignal = "run-fact" | "transcript";

export interface ClaudeWatch {
  readonly status: Worker["status"];
  readonly run: RunFact;
  readonly resultEnded: boolean;
  readonly transcriptEnded: boolean;
  readonly screen: ClaudeScreen;
  readonly followUp: boolean;
  readonly resumed: boolean;
}

export interface ClaudeDecision {
  readonly run: RunFact;
  readonly turnEnded: boolean;
  readonly reopen: boolean;
  readonly signal: TurnSignal | null;
  readonly detail: string | null;
  readonly resumed: boolean;
}

const SPINNERS = new Set(["·", "✢", "✳", "✶", "✻", "✽", "∙", "•", "⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]);
const PROMPTS = new Set(["❯", ">"]);
const IDLE_CHARS = new Set([
  " ",
  "\t",
  "│",
  "|",
  "╭",
  "╮",
  "╰",
  "╯",
  "┌",
  "┐",
  "└",
  "┘",
  "━",
  "─",
  "-",
  "█",
  "▉",
  "▊",
  "▋",
  "▌",
  "▍",
  "▎",
  "▏",
  "▄",
  "▅",
  "▆",
  "▇",
  "░",
  "▒",
  "▓",
  "▀",
]);
const HARD_EXIT: ReadonlySet<RunFact> = new Set(["succeeded", "failed", "stopped"]);
const INTERRUPT = /esc to interrupt/i;

/** The visible pane: a spinner means the CLI is still working; an empty input box means it is idle. */
export function readClaudeScreen(text: string): ClaudeScreen {
  const lines = visible(text).split("\n");
  if (lines.some((line) => isSpinnerLine(line))) return "working";
  if (lines.some((line) => isIdleLine(line))) return "idle";
  return "unknown";
}

/**
 * A Claude Code turn ends on result files, or on an idle prompt together with
 * end_turn. A spinner, or an end_turn the screen does not agree with, leaves it running.
 */
export function claudeWatch(input: ClaudeWatch): ClaudeDecision {
  const resumed = nextResumed(input);
  if (HARD_EXIT.has(input.run)) {
    return { run: input.run, turnEnded: false, reopen: false, signal: "run-fact", detail: input.run, resumed };
  }
  if (input.resultEnded) {
    return { run: input.run, turnEnded: true, reopen: false, signal: "run-fact", detail: "result", resumed };
  }
  const alive = input.screen === "unknown" ? input.run : runningIfListedDead(input.run);
  if (input.screen === "working") {
    return { run: "running", turnEnded: false, reopen: input.status === "done", signal: null, detail: null, resumed };
  }
  const stale = input.followUp && !input.resumed;
  if (input.transcriptEnded && input.screen === "idle" && !stale) {
    return { run: "running", turnEnded: true, reopen: false, signal: "transcript", detail: "end_turn", resumed };
  }
  const dead = alive === "interrupted" || alive === "gone";
  return { run: alive, turnEnded: false, reopen: false, signal: dead ? "run-fact" : null, detail: dead ? alive : null, resumed };
}

function nextResumed(input: ClaudeWatch): boolean {
  if (!input.followUp) return false;
  if (!input.transcriptEnded || input.screen === "working") return true;
  return input.resumed;
}

function runningIfListedDead(run: RunFact): RunFact {
  return run === "interrupted" || run === "gone" ? "running" : run;
}

function isSpinnerLine(line: string): boolean {
  if (INTERRUPT.test(line)) return true;
  const glyph = leadingGlyph(line);
  return glyph !== "" && SPINNERS.has(glyph);
}

function isIdleLine(line: string): boolean {
  let prompts = 0;
  for (const char of line) {
    if (PROMPTS.has(char)) {
      prompts += 1;
      continue;
    }
    if (!IDLE_CHARS.has(char)) return false;
  }
  return prompts === 1;
}

function leadingGlyph(line: string): string {
  const trimmed = line.trim();
  const point = trimmed.codePointAt(0);
  return point === undefined ? "" : String.fromCodePoint(point);
}

function visible(text: string): string {
  const parts = text.split("\u001b");
  const first = parts[0];
  if (first === undefined || parts.length === 1) return text;
  let next = first;
  for (const part of parts.slice(1)) {
    next += part.startsWith("[") ? part.slice(csiEnd(part)) : part;
  }
  return next;
}

function csiEnd(part: string): number {
  for (let i = 1; i < part.length; i += 1) {
    const code = part.charCodeAt(i);
    if (code >= 0x40 && code <= 0x7e) return i + 1;
  }
  return part.length;
}
