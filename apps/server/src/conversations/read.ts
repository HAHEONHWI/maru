import type { DatabaseSync } from "node:sqlite";
import type { Params, Result } from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { int } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

const RECOUNT_SQL = `
UPDATE conversations
SET unread_count = (
  SELECT count(*) FROM messages
  WHERE messages.conversation_id = conversations.id
    AND messages.replaced_by IS NULL
    AND messages.seq > conversations.read_through_seq
    AND (
      messages.kind IN ('assistant', 'card', 'file')
      OR (messages.kind = 'progress' AND json_extract(messages.data, '$.send') = 1)
    )
    AND NOT (
      messages.kind = 'assistant'
      AND json_extract(messages.data, '$.exchange.id') IS NOT NULL
    )
    AND NOT EXISTS (SELECT 1 FROM turns WHERE turns.id = messages.turn_id AND turns.team IS NOT NULL)
)
WHERE id = ?
RETURNING unread_count
`;

export function recountUnread(db: DatabaseSync, conversationId: string): number {
  const row = db.prepare(RECOUNT_SQL).get(conversationId);
  if (row === undefined) throw new Error(`no conversation ${conversationId}`);
  return int(row, "unread_count");
}

export function markRead(db: DatabaseSync, params: Params<"conversation.markRead">): Result<"conversation.markRead"> {
  return withTransaction(db, () => {
    const row = db.prepare("SELECT read_through_seq, unread_count FROM conversations WHERE id = ?").get(params.conversation);
    if (row === undefined) throw new MethodError("not_found", `no conversation ${params.conversation}`);
    const storedSeq = int(row, "read_through_seq");
    if (params.seq <= storedSeq) return { readSeq: storedSeq, unread: int(row, "unread_count") };
    db.prepare("UPDATE conversations SET read_through_seq = ? WHERE id = ?").run(params.seq, params.conversation);
    const unread = recountUnread(db, params.conversation);
    appendEvent(db, { type: "read", ref: params.conversation });
    return { readSeq: params.seq, unread };
  });
}
