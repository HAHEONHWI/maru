import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AccountLog } from "../accounts/accounts.js";
import { insertMessage } from "../conversations/messages.js";
import { appendEvent } from "../db/database.js";
import { int } from "../db/rows.js";
import { EXCHANGE_CAP_REASON } from "./exchange-cap-text.js";

export { EXCHANGE_CAP, EXCHANGE_CAP_REASON, formatBotMessageResult } from "./exchange-cap-text.js";

const EXCHANGE_LIMIT_TYPE = "exchange-limit";
const SKIPPED_EVENT = "bot-message.skipped";

/** Bot turns already started for this exchange, in either bot's chat. */
export function exchangeTurnCount(db: DatabaseSync, exchangeId: string): number {
  const row = db
    .prepare(
      `SELECT count(*) AS n FROM messages
       WHERE kind = 'event'
         AND turn_id IS NOT NULL
         AND json_extract(data, '$.type') = 'bot-message'
         AND json_extract(data, '$.exchange.id') = ?`,
    )
    .get(exchangeId);
  if (row === undefined) return 0;
  return int(row, "n");
}

/** A system row the recipient sees when this delivery starts no turn. */
export function insertExchangeLimit(db: DatabaseSync, conversationId: string, createdAt: string): string {
  const id = randomUUID();
  insertMessage(db, {
    id,
    conversationId,
    kind: "event",
    authorBotId: null,
    turnId: null,
    text: EXCHANGE_CAP_REASON,
    data: { type: EXCHANGE_LIMIT_TYPE },
    createdAt,
    unread: false,
  });
  appendEvent(db, { type: "message", ref: id, createdAt });
  return id;
}

export function logSkippedExchange(log: AccountLog | undefined, exchangeId: string): void {
  log?.("info", SKIPPED_EVENT, { exchange: exchangeId, reason: EXCHANGE_CAP_REASON });
}
