import type { DatabaseSync } from "node:sqlite";
import { int, text, textOrNull, type Row } from "../db/rows.js";
import type { ToolOutcome } from "../loop/engine.js";
import { redactStoredText } from "./redact.js";

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
const TEXT_CLIP = 500;
const SUMMARY_LIMIT = 200;

const SEARCH = `
  SELECT m.seq AS seq, m.kind AS kind, m.text AS text
  FROM messages_fts
  JOIN messages AS m ON m.rowid = messages_fts.rowid
  WHERE messages_fts MATCH ? AND m.conversation_id = ? AND m.replaced_by IS NULL
    AND NOT (m.kind = 'user' AND COALESCE(json_extract(m.data, '$.route.hidden'), 0) = 1)
  ORDER BY m.seq DESC
  LIMIT ?
`;

export function searchHistory(db: DatabaseSync, conversationId: string, query: string, limit = DEFAULT_LIMIT): ToolOutcome {
  const words = query.match(/\p{L}+|\p{N}+/gu) ?? [];
  if (words.length === 0) return failed("The query is empty.");
  const found = matchPhrase(db, `"${words.join(" ")}"`, conversationId, clampLimit(limit));
  if (found === null) return failed("The history search failed.");
  const lines = found.map((row) => {
    const body = textOrNull(row, "text") ?? "";
    const clipped = body.length <= TEXT_CLIP ? body : body.slice(0, TEXT_CLIP);
    return `${String(int(row, "seq"))} ${text(row, "kind")} ${clipped}`;
  });
  const body = lines.length === 0 ? "No matches." : lines.join("\n");
  return {
    status: "done",
    summary: clipSummary(redactStoredText(`History ${query}`)),
    text: redactStoredText(body),
  };
}

function matchPhrase(db: DatabaseSync, phrase: string, conversationId: string, limit: number): readonly Row[] | null {
  try {
    return db.prepare(SEARCH).all(phrase, conversationId, limit);
  } catch {
    return null;
  }
}

function clampLimit(limit: number): number {
  if (!Number.isSafeInteger(limit)) return DEFAULT_LIMIT;
  if (limit < 1) return 1;
  if (limit > MAX_LIMIT) return MAX_LIMIT;
  return limit;
}

function clipSummary(summary: string): string {
  const line = summary.split("\n")[0] ?? "History";
  return line.length <= SUMMARY_LIMIT ? line : line.slice(0, SUMMARY_LIMIT);
}

function failed(message: string): ToolOutcome {
  return { status: "failed", summary: message, text: message };
}
