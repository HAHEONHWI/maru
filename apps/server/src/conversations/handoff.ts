import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { deliverBotMessage, onHandoffAnswer } from "../bots/message.js";
import { appendEvent, newestSeq } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import { onContextExtra, onDirectPost, onPartial, type DirectPost, type LoopHost } from "../loop/engine.js";
import { MethodError } from "../protocol/errors.js";
import { namedMembers } from "./teams.js";
import { clipText, insertMessage } from "./messages.js";
import { buildBrief, handoffCue, type BriefLine, type MentionedBot } from "./handoff-fields.js";

const CONTEXT_ROWS = 8;

interface ConversationRow {
  readonly botId: string;
  readonly kind: string;
}

interface Relay {
  readonly source: string;
  readonly reply: string | null;
  readonly card: string | null;
}

interface Inbound {
  readonly id: string;
  readonly conversationId: string;
  readonly data: Record<string, unknown>;
  readonly relay: Relay;
}

let registered = false;

/** Wires direct-chat mentions into the send path. Safe to call more than once. */
export function registerHandoffs(): void {
  if (registered) return;
  registered = true;
  onDirectPost((host, post) => {
    beginHandoffs(host, post);
  });
  onPartial({
    text(host, turnId, full, piece) {
      mirrorText(host, turnId, full, piece);
    },
    clear(host, turnId) {
      mirrorClear(host, turnId);
    },
  });
  onContextExtra((db, turnId) => cueForTurn(db, turnId));
  onHandoffAnswer((host, turnId, body) => answerHandoff(host, turnId, body));
}

export function beginHandoffs(host: LoopHost, post: DirectPost): void {
  const conversation = conversationOf(host.db, post.conversationId);
  if (conversation === null || conversation.kind !== "main") return;
  const roster = liveBotsExcept(host.db, conversation.botId);
  const blocked = blockedSenders(host.db, post.conversationId);
  const ids = namedMembers(post.text, roster).filter((id) => !blocked.has(id));
  if (ids.length === 0) return;
  rememberHandoffTo(host.db, post.messageId, ids);
  const brief = buildBrief(post.text, priorLines(host.db, post.conversationId, post.messageId));
  for (const botId of ids) {
    try {
      deliverOne(host, conversation.botId, botId, post, brief);
    } catch (error) {
      if (!(error instanceof MethodError)) throw error;
    }
  }
}

function deliverOne(host: LoopHost, senderId: string, botId: string, post: DirectPost, brief: string): void {
  const result = deliverBotMessage(host, {
    senderId,
    bot: botId,
    text: brief,
    key: `handoff:${post.messageId}:${botId}`,
    handoff: { source: post.conversationId },
  });
  if (result.turn === null) return;
  const target = conversationOfMessage(host.db, result.message);
  if (target === null) return;
  const name = botName(host.db, botId);
  const createdAt = host.now().toISOString();
  const id = randomUUID();
  insertMessage(host.db, {
    id,
    conversationId: post.conversationId,
    kind: "event",
    authorBotId: senderId,
    turnId: null,
    text: `Handed to ${name}`,
    data: { type: "handoff", handoff: { bot: botId, name, conversation: target, brief } },
    createdAt,
    unread: false,
  });
  appendEvent(host.db, { type: "message", ref: id, createdAt });
}

function mirrorText(host: LoopHost, turnId: string, full: string, piece: string): void {
  const inbound = inboundForTurn(host.db, turnId);
  if (inbound === null) return;
  const clipped = clipText(full);
  if (inbound.relay.card === null) {
    insertCard(host, inbound, clipped);
    return;
  }
  host.db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(clipped, inbound.relay.card);
  host.hub.pass({
    event: "message.delta",
    seq: newestSeq(host.db),
    data: { conversation: inbound.relay.source, turn: turnId, message: inbound.relay.card, text: piece },
  });
}

function mirrorClear(host: LoopHost, turnId: string): void {
  const inbound = inboundForTurn(host.db, turnId);
  if (inbound === null || inbound.relay.card === null) return;
  if (storedText(host.db, inbound.relay.card).length === 0) return;
  host.db.prepare("UPDATE messages SET text = ? WHERE id = ?").run("", inbound.relay.card);
  appendEvent(host.db, { type: "message", ref: inbound.relay.card, createdAt: host.now().toISOString() });
}

function answerHandoff(host: LoopHost, turnId: string, body: string): boolean {
  const inbound = inboundForTurn(host.db, turnId);
  if (inbound === null) return false;
  const clipped = clipText(body);
  let cardId = inbound.relay.card;
  let changed = false;
  if (cardId === null) {
    cardId = insertCard(host, inbound, clipped);
    changed = true;
  } else if (storedText(host.db, cardId) !== clipped) {
    host.db.prepare("UPDATE messages SET text = ? WHERE id = ?").run(clipped, cardId);
    appendEvent(host.db, { type: "message", ref: cardId, createdAt: host.now().toISOString() });
    changed = true;
  }
  const fresh = inboundForTurn(host.db, turnId) ?? inbound;
  markReply(host.db, fresh.id, fresh.data, cardId);
  if (changed) host.hub.flush();
  return true;
}

function insertCard(host: LoopHost, inbound: Inbound, body: string): string {
  const botId = botOf(host.db, inbound.conversationId);
  if (botId === null) throw new Error("handoff target has no bot");
  const cardId = randomUUID();
  const createdAt = host.now().toISOString();
  insertMessage(host.db, {
    id: cardId,
    conversationId: inbound.relay.source,
    kind: "card",
    authorBotId: botId,
    turnId: null,
    text: body,
    data: {
      routine: null,
      link: { bot: botId, name: botName(host.db, botId), conversation: inbound.conversationId },
    },
    createdAt,
    unread: true,
  });
  appendEvent(host.db, { type: "message", ref: cardId, createdAt });
  const relay = record(inbound.data["handoff"]) ?? {};
  const data = { ...inbound.data, handoff: { ...relay, card: cardId } };
  host.db.prepare("UPDATE messages SET data = ? WHERE id = ?").run(JSON.stringify(data), inbound.id);
  return cardId;
}

function markReply(db: DatabaseSync, messageId: string, data: Record<string, unknown>, cardId: string): void {
  const relay = record(data["handoff"]) ?? {};
  db.prepare("UPDATE messages SET data = ? WHERE id = ?").run(
    JSON.stringify({ ...data, handoff: { ...relay, reply: cardId } }),
    messageId,
  );
}

function cueForTurn(db: DatabaseSync, turnId: string): string | null {
  const turn = db.prepare("SELECT conversation_id, trigger FROM turns WHERE id = ?").get(turnId);
  if (turn === undefined) return null;
  const trigger = text(turn, "trigger");
  if (trigger !== "user" && trigger !== "retry") return null;
  const row =
    trigger === "user"
      ? db.prepare("SELECT data FROM messages WHERE turn_id = ? AND kind = 'user' LIMIT 1").get(turnId)
      : db
          .prepare(
            `SELECT data FROM messages
             WHERE conversation_id = ? AND kind = 'user' AND json_extract(data, '$.handoffTo') IS NOT NULL
             ORDER BY seq DESC LIMIT 1`,
          )
          .get(text(turn, "conversation_id"));
  if (row === undefined) return null;
  const ids = stringList(parseObject(text(row, "data"))["handoffTo"]);
  if (ids.length === 0) return null;
  const mentioned: MentionedBot[] = [];
  for (const id of ids) {
    const bot = db.prepare("SELECT name FROM bots WHERE id = ?").get(id);
    if (bot === undefined) continue;
    mentioned.push({ id, name: text(bot, "name") });
  }
  return mentioned.length === 0 ? null : handoffCue(mentioned);
}

function rememberHandoffTo(db: DatabaseSync, messageId: string, ids: readonly string[]): void {
  const row = db.prepare("SELECT data FROM messages WHERE id = ?").get(messageId);
  if (row === undefined) return;
  const data = parseObject(text(row, "data"));
  data["handoffTo"] = [...ids];
  db.prepare("UPDATE messages SET data = ? WHERE id = ?").run(JSON.stringify(data), messageId);
}

function priorLines(db: DatabaseSync, conversationId: string, messageId: string): BriefLine[] {
  const rows = db
    .prepare(
      `SELECT kind, text FROM messages
       WHERE conversation_id = ? AND id != ? AND kind IN ('user', 'assistant') AND replaced_by IS NULL
       ORDER BY seq DESC
       LIMIT ?`,
    )
    .all(conversationId, messageId, CONTEXT_ROWS);
  const lines: BriefLine[] = [];
  for (const row of rows) {
    const kind = text(row, "kind");
    if (kind !== "user" && kind !== "assistant") continue;
    lines.push({ role: kind, text: textOrNull(row, "text") ?? "" });
  }
  lines.reverse();
  return lines;
}

function liveBotsExcept(db: DatabaseSync, botId: string): { id: string; name: string }[] {
  return db
    .prepare("SELECT id, name FROM bots WHERE archived_at IS NULL AND id != ? ORDER BY id")
    .all(botId)
    .map((row) => ({ id: text(row, "id"), name: text(row, "name") }));
}

function blockedSenders(db: DatabaseSync, conversationId: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT json_extract(data, '$.from') AS from_id
       FROM messages
       WHERE conversation_id = ?
         AND kind = 'event'
         AND json_extract(data, '$.type') = 'bot-message'
         AND json_extract(data, '$.handoff.source') IS NOT NULL
         AND json_extract(data, '$.handoff.reply') IS NULL`,
    )
    .all(conversationId);
  const blocked = new Set<string>();
  for (const row of rows) {
    const from = textOrNull(row, "from_id");
    if (from !== null) blocked.add(from);
  }
  return blocked;
}

function inboundForTurn(db: DatabaseSync, turnId: string): Inbound | null {
  const rows = db.prepare("SELECT id, conversation_id, data FROM messages WHERE turn_id = ? AND kind = 'event'").all(turnId);
  for (const row of rows) {
    const data = parseObject(text(row, "data"));
    if (data["type"] !== "bot-message") continue;
    const relay = relayOf(data["handoff"]);
    if (relay === null) continue;
    return { id: text(row, "id"), conversationId: text(row, "conversation_id"), data, relay };
  }
  return null;
}

function relayOf(value: unknown): Relay | null {
  const relay = record(value);
  if (relay === null) return null;
  const source = relay["source"];
  if (typeof source !== "string" || source.length === 0) return null;
  const reply = relay["reply"];
  const card = relay["card"];
  return {
    source,
    reply: typeof reply === "string" && reply.length > 0 ? reply : null,
    card: typeof card === "string" && card.length > 0 ? card : null,
  };
}

function conversationOf(db: DatabaseSync, id: string): ConversationRow | null {
  const row = db.prepare("SELECT bot_id, kind FROM conversations WHERE id = ?").get(id);
  if (row === undefined) return null;
  return { botId: text(row, "bot_id"), kind: text(row, "kind") };
}

function conversationOfMessage(db: DatabaseSync, messageId: string): string | null {
  const row = db.prepare("SELECT conversation_id FROM messages WHERE id = ?").get(messageId);
  return row === undefined ? null : text(row, "conversation_id");
}

function botOf(db: DatabaseSync, conversationId: string): string | null {
  const row = db.prepare("SELECT bot_id FROM conversations WHERE id = ?").get(conversationId);
  return row === undefined ? null : text(row, "bot_id");
}

function botName(db: DatabaseSync, botId: string): string {
  const row = db.prepare("SELECT name FROM bots WHERE id = ?").get(botId);
  const name = row === undefined ? "" : text(row, "name").trim().slice(0, 200);
  return name.length > 0 ? name : botId;
}

function storedText(db: DatabaseSync, id: string): string {
  const row = db.prepare("SELECT text FROM messages WHERE id = ?").get(id);
  return row === undefined ? "" : (textOrNull(row, "text") ?? "");
}

function parseObject(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value);
  return record(parsed) ?? {};
}

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) ids.push(item);
  }
  return ids;
}
