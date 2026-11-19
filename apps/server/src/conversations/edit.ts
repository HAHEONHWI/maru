import type { DatabaseSync } from "node:sqlite";
import { appendEvent } from "../db/database.js";
import { int, text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import { recountUnread } from "./read.js";

export function editMessage(
  db: DatabaseSync,
  input: {
    readonly conversationId: string;
    readonly messageId: string;
    readonly text: string;
    readonly now: string;
  },
): void {
  const row = db
    .prepare("SELECT conversation_id, kind, replaced_by, seq FROM messages WHERE id = ?")
    .get(input.messageId);
  if (row === undefined || text(row, "conversation_id") !== input.conversationId) {
    throw new MethodError("not_found", `no message ${input.messageId}`);
  }
  if (text(row, "kind") !== "user" || textOrNull(row, "replaced_by") !== null) {
    throw new MethodError("conflict", "that message cannot be edited");
  }
  db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(input.text, input.messageId);
  const marked = db
    .prepare(
      `SELECT id FROM messages
       WHERE conversation_id = ? AND seq > ? AND replaced_by IS NULL
       ORDER BY seq ASC`,
    )
    .all(input.conversationId, int(row, "seq"))
    .map((item) => text(item, "id"));
  for (const id of marked) {
    db.prepare("UPDATE messages SET replaced_by = ? WHERE id = ?").run(input.messageId, id);
  }
  appendEvent(db, { type: "message", ref: input.messageId, createdAt: input.now });
  for (const id of marked) appendEvent(db, { type: "message", ref: id, createdAt: input.now });
  recountUnread(db, input.conversationId);
}
