import { clip, splitLines } from "./transcript.js";
import type { TranscriptFollower, TranscriptRow, TranscriptState } from "./transcript.js";

const SUMMARY_MAX = 200;

type RowState = "running" | "done" | "error";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLine(line: string): Readonly<Record<string, unknown>> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed["isSidechain"] === true || parsed["isMeta"] === true) return null;
  const type = parsed["type"];
  if (type !== "user" && type !== "assistant") return null;
  return parsed;
}

function settleStep(rows: readonly TranscriptRow[], block: Readonly<Record<string, unknown>>): readonly TranscriptRow[] {
  const id = block["tool_use_id"];
  if (typeof id !== "string") return rows;
  const state: RowState = block["is_error"] === true ? "error" : "done";
  const index = rows.findIndex((row) => row.kind === "step" && row.id === id);
  const target = rows[index];
  if (target === undefined || target.kind !== "step") return rows;
  const next = [...rows];
  next[index] = { ...target, state };
  return next;
}

function applyUser(state: TranscriptState, line: Readonly<Record<string, unknown>>): TranscriptState {
  const message = line["message"];
  if (!isRecord(message)) return state;
  const content = message["content"];
  const texts: string[] = [];
  let rows = state.rows;
  if (typeof content === "string") {
    texts.push(content);
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (!isRecord(block)) continue;
      const type = block["type"];
      if (type === "text" && typeof block["text"] === "string") {
        texts.push(block["text"]);
        continue;
      }
      if (type === "tool_result") rows = settleStep(rows, block);
    }
  } else {
    return state;
  }
  const text = texts.join("\n");
  const nextRows = text === "" ? rows : [...rows, { kind: "user", text } as const];
  return { rows: nextRows, turnEnded: false, rest: state.rest };
}

function applyAssistant(state: TranscriptState, line: Readonly<Record<string, unknown>>): TranscriptState {
  const message = line["message"];
  const content = isRecord(message) ? message["content"] : undefined;
  const stopReason = isRecord(message) ? message["stop_reason"] : undefined;
  const turnEnded = stopReason === "end_turn" || stopReason === "stop_sequence";
  if (typeof content === "string") {
    const rows = content === "" ? state.rows : [...state.rows, { kind: "assistant", text: content } as const];
    return { rows, turnEnded, rest: state.rest };
  }
  if (!Array.isArray(content)) return { rows: state.rows, turnEnded, rest: state.rest };
  let rows = state.rows;
  for (const block of content as readonly unknown[]) {
    if (!isRecord(block)) continue;
    const type = block["type"];
    if (type === "text" && typeof block["text"] === "string" && block["text"] !== "") {
      rows = [...rows, { kind: "assistant", text: block["text"] } as const];
      continue;
    }
    if (type === "tool_use" && typeof block["id"] === "string" && typeof block["name"] === "string") {
      rows = [
        ...rows,
        {
          kind: "step",
          id: block["id"],
          tool: block["name"],
          summary: clip(JSON.stringify(block["input"] ?? null), SUMMARY_MAX),
          state: "running",
        } as const,
      ];
    }
  }
  return { rows, turnEnded, rest: state.rest };
}

function applyLine(state: TranscriptState, line: string): TranscriptState {
  const parsed = parseLine(line);
  if (parsed === null) return state;
  if (parsed["type"] === "user") return applyUser(state, parsed);
  return applyAssistant(state, parsed);
}

export const followClaude: TranscriptFollower = (state, chunk) => {
  const { lines, rest } = splitLines(state.rest, chunk);
  let next: TranscriptState = { rows: state.rows, turnEnded: state.turnEnded, rest: "" };
  for (const line of lines) next = applyLine(next, line);
  return { rows: next.rows, turnEnded: next.turnEnded, rest };
};
