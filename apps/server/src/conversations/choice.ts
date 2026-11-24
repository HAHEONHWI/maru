import type { DatabaseSync } from "node:sqlite";
import { choice, parse, type Choice, type ChoiceAnswer } from "@chaeyn/maru-protocol";
import { appendEvent } from "../db/database.js";
import { text } from "../db/rows.js";

interface Answering {
  readonly text: string;
  readonly replyTo?: string;
}

/** The stored choice of an assistant row, or null when the row has none. */
export function choiceOf(value: unknown): Choice | null {
  if (value === undefined || value === null) return null;
  const parsed = parse(choice, value);
  return parsed.ok ? parsed.value : null;
}

/** The plain-text copy that a client without choice cards shows and the bot reads back. */
export function choiceText(card: Pick<Choice, "question" | "options">): string {
  const rows = card.options.map((option) =>
    option.description === undefined ? `${option.key}. ${option.label}` : `${option.key}. ${option.label} — ${option.description}`,
  );
  return [card.question, "", ...rows].join("\n");
}

/** A reply to the card that names one of its labels picks that row. Anything else answers by text. */
export function answerFor(card: Choice, cardId: string, message: Answering): ChoiceAnswer {
  if (message.replyTo !== cardId) return { by: "text" };
  const picked = card.options.find((option) => option.label === message.text.trim());
  return picked === undefined ? { by: "text" } : { by: "option", key: picked.key };
}

/** Marks every open choice card in the conversation answered by this message, and tells clients. */
export function answerOpenChoices(db: DatabaseSync, conversationId: string, message: Answering, now: string): void {
  const rows = db
    .prepare(
      `SELECT id, data FROM messages
       WHERE conversation_id = ? AND kind = 'assistant' AND replaced_by IS NULL
         AND json_extract(data, '$.choice') IS NOT NULL
         AND json_extract(data, '$.choice.answer') IS NULL`,
    )
    .all(conversationId);
  for (const row of rows) {
    const id = text(row, "id");
    const data = JSON.parse(text(row, "data")) as Record<string, unknown>;
    const card = choiceOf(data["choice"]);
    if (card === null) continue;
    const answered = { ...data, choice: { ...card, answer: answerFor(card, id, message) } };
    db.prepare("UPDATE messages SET data = ? WHERE id = ?").run(JSON.stringify(answered), id);
    appendEvent(db, { type: "message", ref: id, createdAt: now });
  }
}
