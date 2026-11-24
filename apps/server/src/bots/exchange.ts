import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { exchange, parse, type Exchange } from "@chaeyn/maru-protocol";
import { text } from "../db/rows.js";

export type { Exchange };

/** A stored exchange object, or null when the row is not part of one. */
export function readExchange(value: unknown): Exchange | null {
  if (value === undefined || value === null) return null;
  const parsed = parse(exchange, value);
  return parsed.ok ? parsed.value : null;
}

/** The exchange already on a bot turn, or null when that turn has none. */
export function exchangeOnTurn(db: DatabaseSync, turnId: string): Exchange | null {
  const rows = db.prepare("SELECT data FROM messages WHERE turn_id = ? AND kind = 'event'").all(turnId);
  for (const row of rows) {
    const data = recordOf(text(row, "data"));
    if (data["type"] !== "bot-message") continue;
    const found = readExchange(data["exchange"]);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Continues the exchange of the turn named by a `reply:` key.
 * A first message starts a new one. `bots` is sorted so both chats agree.
 */
export function exchangeForDelivery(db: DatabaseSync, key: string, senderId: string, recipientId: string): Exchange {
  if (key.startsWith("reply:")) {
    const found = exchangeOnTurn(db, key.slice("reply:".length));
    if (found !== null) return found;
  }
  const bots = [senderId, recipientId].sort();
  const left = bots[0];
  const right = bots[1];
  if (left === undefined || right === undefined) throw new Error("an exchange needs two bots");
  return { id: randomUUID(), bots: [left, right] };
}

function recordOf(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("stored bot message data is not an object");
  }
  return parsed as Record<string, unknown>;
}
