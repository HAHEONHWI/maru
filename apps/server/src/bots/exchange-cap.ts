import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AccountLog } from "../accounts/accounts.js";
import { insertMessage } from "../conversations/messages.js";
import { appendEvent } from "../db/database.js";
import { int } from "../db/rows.js";

/** Turns one exchange may start. A later exchange has its own count. */
export const EXCHANGE_CAP = 5;

/** Shown to the sender and written in the recipient's chat when the cap is hit. */
export const EXCHANGE_CAP_REASON = "Not answered: this exchange reached 5 messages";

const EXCHANGE_LIMIT_TYPE = "exchange-limit";
const SKIPPED_EVENT = "bot-message.skipped";

type PrintedMessage = {
  readonly message: string;
  readonly turn: string | null;
  readonly reason?: string;
};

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

/** What `maru bot message` prints. A missing turn is the exchange cap. */
export function formatBotMessageResult(result: PrintedMessage): string {
  if (result.turn === null) return `${result.reason ?? EXCHANGE_CAP_REASON}\n`;
  return `${result.message} ${result.turn}\n`;
}
