import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  appearance,
  chain,
  allowlist,
  chainEntry,
  parse,
  PERMISSION_MODES,
  type Bot,
  type Conversation,
  type Params,
  type PermissionMode,
  type Schema,
} from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { int, json, jsonOrNull, text, textOrNull, type Row } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

const BOT_COLUMNS =
  "id, name, appearance, orchestrator, fallback_chain, effort, permission_mode, allowlist, device_pin, created_at";

const CONVERSATION_COLUMNS = `id, bot_id, kind, title, model_override, effort, permission_mode,
  read_through_seq, unread_count,
  (SELECT coalesce(max(seq), 0) FROM messages WHERE conversation_id = conversations.id) AS last_seq`;

export function listBots(db: DatabaseSync): { bots: Bot[]; conversations: Conversation[] } {
  const bots = db
    .prepare(`SELECT ${BOT_COLUMNS} FROM bots WHERE archived_at IS NULL ORDER BY created_at, id`)
    .all()
    .map((row) => toBot(row));
  const conversations = db
    .prepare(
      `SELECT ${CONVERSATION_COLUMNS} FROM conversations
       WHERE bot_id IN (SELECT id FROM bots WHERE archived_at IS NULL)
       ORDER BY created_at, id`,
    )
    .all()
    .map((row) => toConversation(row));
  return { bots, conversations };
}

/** A bot that is not archived, or null. */
export function readBot(db: DatabaseSync, id: string): Bot | null {
  const row = db.prepare(`SELECT ${BOT_COLUMNS} FROM bots WHERE id = ? AND archived_at IS NULL`).get(id);
  return row === undefined ? null : toBot(row);
}

export function readConversation(db: DatabaseSync, id: string): Conversation | null {
  const row = db.prepare(`SELECT ${CONVERSATION_COLUMNS} FROM conversations WHERE id = ?`).get(id);
  return row === undefined ? null : toConversation(row);
}

/**
 * Create a bot and its main conversation. The client chooses the id, so a
 * resend returns the bot it already made and stores no second event.
 */
export function createBot(db: DatabaseSync, params: Params<"bot.create">, now: string): Bot {
  if (params.permission === "full" && params.confirm !== "full-access") {
    throw new MethodError("confirmation_required", "Full access needs confirm: full-access");
  }
  return withTransaction(db, () => {
    const existing = db.prepare("SELECT archived_at FROM bots WHERE id = ?").get(params.id);
    if (existing !== undefined) {
      const bot = readBot(db, params.id);
      if (bot === null) throw new MethodError("conflict", `bot ${params.id} was deleted`);
      return bot;
    }
    if (params.device !== undefined && params.device !== null) assertDevice(db, params.device);
    for (const entry of params.chain ?? []) assertAccount(db, entry.account);

    db.prepare(
      `INSERT INTO bots (id, name, appearance, fallback_chain, effort, permission_mode, allowlist, device_pin, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      params.id,
      params.name,
      JSON.stringify(params.appearance ?? {}),
      JSON.stringify(params.chain ?? []),
      params.effort ?? null,
      params.permission ?? null,
      JSON.stringify(params.allowlist ?? []),
      params.device ?? null,
      now,
    );
    const conversationId = randomUUID();
    db.prepare("INSERT INTO conversations (id, bot_id, kind, created_at) VALUES (?, ?, 'main', ?)").run(
      conversationId,
      params.id,
      now,
    );
    appendEvent(db, { type: "bot", ref: params.id, createdAt: now });
    appendEvent(db, { type: "conversation", ref: conversationId, createdAt: now });
    const bot = readBot(db, params.id);
    if (bot === null) throw new Error("bot insert did not return a row");
    return bot;
  });
}

/**
 * Remove the bot row and its conversations. The caller removes the folder
 * first, so a database failure can be retried. A second call is `not_found`.
 * Foreign keys are on and nothing cascades, so child rows go first.
 */
export function deleteBot(db: DatabaseSync, id: string, now: string): void {
  withTransaction(db, () => {
    const existing = db.prepare("SELECT id FROM bots WHERE id = ?").get(id);
    if (existing === undefined) throw new MethodError("not_found", `no bot ${id}`);
    const conversations = db
      .prepare("SELECT id FROM conversations WHERE bot_id = ?")
      .all(id)
      .map((row) => text(row, "id"));
    if (conversations.length > 0) {
      const marks = conversations.map(() => "?").join(", ");
      db.prepare(`UPDATE messages SET replaced_by = NULL WHERE conversation_id IN (${marks})`).run(...conversations);
      db.prepare(
        `UPDATE messages SET replaced_by = NULL WHERE replaced_by IN (SELECT id FROM messages WHERE conversation_id IN (${marks}))`,
      ).run(...conversations);
      db.prepare(`DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id IN (${marks}))`).run(
        ...conversations,
      );
      db.prepare(`DELETE FROM messages WHERE conversation_id IN (${marks})`).run(...conversations);
    }
    db.prepare("UPDATE messages SET author_bot_id = NULL WHERE author_bot_id = ?").run(id);
    if (conversations.length > 0) {
      const marks = conversations.map(() => "?").join(", ");
      db.prepare(`DELETE FROM turns WHERE conversation_id IN (${marks})`).run(...conversations);
      db.prepare(`DELETE FROM approvals WHERE conversation_id IN (${marks}) OR bot_id = ?`).run(...conversations, id);
      db.prepare(`UPDATE media SET conversation_id = NULL WHERE conversation_id IN (${marks})`).run(...conversations);
      db.prepare("DELETE FROM conversations WHERE bot_id = ?").run(id);
    }
    db.prepare("DELETE FROM approvals WHERE bot_id = ?").run(id);
    db.prepare("DELETE FROM bots WHERE id = ?").run(id);
    appendEvent(db, { type: "bot", ref: id, createdAt: now });
  });
}

function assertDevice(db: DatabaseSync, id: string): void {
  const row = db.prepare("SELECT 1 FROM devices WHERE id = ? AND revoked_at IS NULL").get(id);
  if (row === undefined) throw new MethodError("not_found", `no device ${id}`);
}

function assertAccount(db: DatabaseSync, id: string): void {
  const row = db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(id);
  if (row === undefined) throw new MethodError("not_found", `no account ${id}`);
}

function toBot(row: Row): Bot {
  return {
    id: text(row, "id"),
    name: text(row, "name"),
    appearance: stored(appearance, json(row, "appearance"), "appearance"),
    orchestrator: int(row, "orchestrator") === 1,
    chain: stored(chain, json(row, "fallback_chain"), "fallback_chain"),
    effort: textOrNull(row, "effort"),
    permission: permissionOrNull(textOrNull(row, "permission_mode")),
    allowlist: stored(allowlist, json(row, "allowlist"), "allowlist"),
    device: textOrNull(row, "device_pin"),
    createdAt: text(row, "created_at"),
  };
}

function toConversation(row: Row): Conversation {
  const kind = text(row, "kind");
  if (kind !== "main" && kind !== "briefing" && kind !== "group" && kind !== "worker") {
    throw new Error(`unknown conversation kind ${kind}`);
  }
  const model = jsonOrNull(row, "model_override");
  return {
    id: text(row, "id"),
    bot: text(row, "bot_id"),
    kind,
    title: textOrNull(row, "title"),
    model: model === null ? null : stored(chainEntry, model, "model_override"),
    effort: textOrNull(row, "effort"),
    permission: permissionOrNull(textOrNull(row, "permission_mode")),
    lastSeq: int(row, "last_seq"),
    readSeq: int(row, "read_through_seq"),
    unread: int(row, "unread_count"),
  };
}

function permissionOrNull(value: string | null): PermissionMode | null {
  if (value === null) return null;
  const mode = PERMISSION_MODES.find((candidate) => candidate === value);
  if (mode === undefined) throw new Error(`unknown permission mode ${value}`);
  return mode;
}

function stored<T>(schema: Schema<T>, value: unknown, column: string): T {
  const parsed = parse(schema, value);
  if (!parsed.ok) throw new Error(`stored ${column} does not match the protocol`);
  return parsed.value;
}
