import type { DatabaseSync } from "node:sqlite";
import type { Attachment, Params, QueuedItem, Result } from "@chaeyn/maru-protocol";
import type { Row } from "../db/rows.js";
import { text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

const QUEUE_SQL = `
SELECT turns.id AS turn_id, messages.id AS message_id, messages.text AS text, messages.data AS data,
       messages.created_at AS created_at
FROM turns
JOIN messages ON messages.turn_id = turns.id AND messages.kind = 'user' AND messages.replaced_by IS NULL
WHERE turns.conversation_id = ?
  AND turns.status = 'running'
  AND turns.queued = 1
  AND turns.trigger = 'user'
ORDER BY turns.rowid ASC
`;

export function listQueue(db: DatabaseSync, conversationId: string): QueuedItem[] {
  const rows = db.prepare(QUEUE_SQL).all(conversationId);
  return rows.map((row, position) => toQueuedItem(row, position));
}

export function readQueue(db: DatabaseSync, params: Params<"conversation.queue.list">): Result<"conversation.queue.list"> {
  const conversation = db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(params.conversation);
  if (conversation === undefined) throw new MethodError("not_found", `no conversation ${params.conversation}`);
  return { items: listQueue(db, params.conversation) };
}

function toQueuedItem(row: Row, position: number): QueuedItem {
  const data = parseData(row);
  const editedAt = data["editedAt"];
  return {
    turn: text(row, "turn_id"),
    message: text(row, "message_id"),
    text: textOrNull(row, "text") ?? "",
    attachments: attachmentsOf(data["attachments"]),
    createdAt: text(row, "created_at"),
    editedAt: typeof editedAt === "string" ? editedAt : null,
    position,
  };
}

function parseData(row: Row): Record<string, unknown> {
  const raw = textOrNull(row, "data");
  if (raw === null) return {};
  const value = JSON.parse(raw) as unknown;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function attachmentsOf(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  const attachments: Attachment[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const media = record["media"];
    const name = record["name"];
    const type = record["type"];
    const size = record["size"];
    if (typeof media !== "string" || typeof name !== "string" || typeof type !== "string" || typeof size !== "number") {
      continue;
    }
    attachments.push({ media, name, type, size });
  }
  return attachments;
}
