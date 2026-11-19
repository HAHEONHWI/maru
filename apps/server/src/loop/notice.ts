import type { DatabaseSync } from "node:sqlite";
import { readBot } from "../bots/bots.js";
import { appendEvent } from "../db/database.js";
import { text } from "../db/rows.js";

export function writeTurnNotice(db: DatabaseSync, conversationId: string, messageId: string, now: string): void {
  const row = db.prepare("SELECT bot_id FROM conversations WHERE id = ?").get(conversationId);
  if (row === undefined || readBot(db, text(row, "bot_id")) === null) return;
  appendEvent(db, { type: "notice", ref: messageId, createdAt: now });
}
