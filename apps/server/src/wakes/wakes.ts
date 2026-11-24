import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parse, wake as wakeSchema, type Params, type Wake } from "@chaeyn/maru-protocol";
import { withTransaction } from "../db/database.js";
import { int, text, textOrNull, type Row } from "../db/rows.js";
import { startTurn, type LoopHost } from "../loop/engine.js";
import { chainFor } from "../loop/fallback.js";
import { backgroundTarget } from "../models/tasks.js";
import { MethodError } from "../protocol/errors.js";
import type { Caller } from "../protocol/dispatch.js";
import { CHECK_IN_PROMPT, followUpPrompt, GREETING_PROMPT, skillNoticePrompt } from "./prompts.js";

/** Spec 0037 limits. */
export const WAITING_LIMIT = 10;
export const MINUTE_MS = 60_000;
export const MAX_AHEAD_MS = 30 * 24 * 60 * MINUTE_MS;
const KEPT_MS = 30 * 24 * 60 * MINUTE_MS;
const LIST_LIMIT = 1000;

const COLUMNS = "id, bot_id, conversation_id, kind, due_at, note, state, turn_id, created_at";

export function listWakes(db: DatabaseSync, caller: Caller, bot: string | undefined): { wakes: Wake[] } {
  const own = caller.kind === "bot" ? caller.botId : undefined;
  if (own !== undefined && bot !== undefined && bot !== own) {
    throw new MethodError("forbidden", "a bot can only list its own follow-ups");
  }
  const target = own ?? bot;
  const rows =
    target === undefined
      ? db.prepare(`SELECT ${COLUMNS} FROM wakes WHERE state = 'waiting' ORDER BY due_at, id LIMIT ${String(LIST_LIMIT)}`).all()
      : db
          .prepare(
            `SELECT ${COLUMNS} FROM wakes WHERE state = 'waiting' AND bot_id = ? ORDER BY due_at, id LIMIT ${String(LIST_LIMIT)}`,
          )
          .all(target);
  return { wakes: rows.map((row) => toWake(row)) };
}

export function createWake(db: DatabaseSync, caller: Caller, params: Params<"wake.create">, now: Date): Wake {
  const existing = readWake(db, params.id);
  if (existing !== null) {
    if (caller.kind === "bot" && existing.bot !== caller.botId) {
      throw new MethodError("conflict", "that id belongs to another bot's wake");
    }
    return existing;
  }
  if ((params.at === undefined) === (params.inMinutes === undefined)) {
    throw new MethodError("invalid_params", "give either at or inMinutes");
  }
  const due = params.at === undefined ? now.getTime() + (params.inMinutes ?? 0) * MINUTE_MS : Date.parse(params.at);
  const ahead = due - now.getTime();
  if (!Number.isFinite(due) || ahead < MINUTE_MS) {
    throw new MethodError("invalid_params", "a follow-up is due at least 1 minute from now");
  }
  if (ahead > MAX_AHEAD_MS) throw new MethodError("invalid_params", "a follow-up is due at most 30 days from now");
  const target = targetOf(db, caller, params.bot);
  const nowIso = now.toISOString();
  withTransaction(db, () => {
    const waiting = db.prepare("SELECT count(*) AS n FROM wakes WHERE bot_id = ? AND state = 'waiting'").get(target.botId);
    if (waiting !== undefined && int(waiting, "n") >= WAITING_LIMIT) {
      throw new MethodError("conflict", `this bot already has ${String(WAITING_LIMIT)} follow-ups waiting`);
    }
    if (caller.kind === "bot" && startedByWake(db, caller.turnId)) {
      const made = db.prepare("SELECT 1 FROM wakes WHERE source_turn_id = ? LIMIT 1").get(caller.turnId);
      if (made !== undefined) {
        throw new MethodError("conflict", "a turn started by a wake can schedule only one follow-up");
      }
    }
    db.prepare(
      `INSERT INTO wakes (id, bot_id, conversation_id, kind, due_at, note, created_at, state, turn_id, source_turn_id)
       VALUES (?, ?, ?, 'follow-up', ?, ?, ?, 'waiting', NULL, ?)`,
    ).run(
      params.id,
      target.botId,
      target.conversationId,
      new Date(due).toISOString(),
      params.note,
      nowIso,
      caller.kind === "bot" ? caller.turnId : null,
    );
  });
  const created = readWake(db, params.id);
  if (created === null) throw new Error("wake insert did not return a row");
  return created;
}

export function cancelWake(db: DatabaseSync, caller: Caller, params: Params<"wake.cancel">): void {
  withTransaction(db, () => {
    const row = db.prepare("SELECT bot_id, state FROM wakes WHERE id = ?").get(params.id);
    if (row === undefined || (caller.kind === "bot" && text(row, "bot_id") !== caller.botId)) {
      throw new MethodError("not_found", `no follow-up ${params.id}`);
    }
    const state = text(row, "state");
    if (state === "cancelled") return;
    if (state !== "waiting") throw new MethodError("conflict", `follow-up ${params.id} already ${state}`);
    db.prepare("UPDATE wakes SET state = 'cancelled' WHERE id = ? AND state = 'waiting'").run(params.id);
  });
}

/** Spec 0037: a new bot says hello first, once, when a turn could run. */
export function greetNewBot(host: LoopHost, botId: string): void {
  const conversationId = mainConversationOf(host.db, botId);
  if (conversationId === null) return;
  if (chainFor(host.db, conversationId).length === 0) return;
  const id = randomUUID();
  const nowIso = host.now().toISOString();
  const inserted = withTransaction(host.db, () => {
    const greeted = host.db.prepare("SELECT 1 FROM wakes WHERE bot_id = ? AND kind = 'greeting' LIMIT 1").get(botId);
    if (greeted !== undefined) return false;
    insertFired(host.db, id, botId, conversationId, "greeting", nowIso);
    return true;
  });
  if (!inserted) return;
  launchWake(host, id, conversationId, GREETING_PROMPT);
}

const NOTICE_DESCRIPTION_LIMIT = 300;

/**
 * Spec 0036 §Notice: after the skill loop applied a create, the bot of
 * `conversationId` says so there in its own words. Returns the wake turn, or
 * null when the conversation is gone or has no model. Writes no wake row.
 */
export function announceSkill(
  host: LoopHost,
  input: { readonly conversationId: string; readonly skill: string; readonly description: string },
): string | null {
  const live = host.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(input.conversationId);
  if (live === undefined) return null;
  if (chainFor(host.db, input.conversationId).length === 0) return null;
  const description = input.description.replace(/\s+/g, " ").trim().slice(0, NOTICE_DESCRIPTION_LIMIT);
  try {
    return startTurn(host, {
      conversationId: input.conversationId,
      trigger: "wake",
      prompt: skillNoticePrompt(input.skill, description),
    }).turn;
  } catch {
    return null;
  }
}

/** Fires every follow-up and check-in that is due now. */
export function fireDueWakes(host: LoopHost): void {
  const now = host.now();
  const nowIso = now.toISOString();
  const due = host.db
    .prepare(
      `SELECT id, conversation_id, note FROM wakes WHERE state = 'waiting' AND kind = 'follow-up' AND due_at <= ?
       ORDER BY due_at, id`,
    )
    .all(nowIso);
  for (const row of due) {
    const id = text(row, "id");
    const claimed = host.db.prepare("UPDATE wakes SET state = 'fired' WHERE id = ? AND state = 'waiting'").run(id);
    if (Number(claimed.changes) === 0) continue;
    launchWake(host, id, text(row, "conversation_id"), followUpPrompt(textOrNull(row, "note") ?? ""));
  }
  const checkIns = host.db
    .prepare(
      `SELECT id, check_in_minutes, check_in_next_at FROM bots
       WHERE archived_at IS NULL AND check_in_minutes IS NOT NULL AND check_in_next_at IS NOT NULL AND check_in_next_at <= ?
       ORDER BY check_in_next_at, id`,
    )
    .all(nowIso);
  for (const row of checkIns) fireCheckIn(host, row, now);
  host.db
    .prepare("DELETE FROM wakes WHERE state != 'waiting' AND created_at < ?")
    .run(new Date(now.getTime() - KEPT_MS).toISOString());
}

/** At start-up a check-in that came due while the server was off is skipped to its next interval. */
export function skipMissedCheckIns(db: DatabaseSync, now: Date): void {
  const rows = db
    .prepare(
      `SELECT id, check_in_minutes, check_in_next_at FROM bots
       WHERE archived_at IS NULL AND check_in_minutes IS NOT NULL AND check_in_next_at IS NOT NULL AND check_in_next_at <= ?`,
    )
    .all(now.toISOString());
  for (const row of rows) {
    const interval = int(row, "check_in_minutes") * MINUTE_MS;
    const was = Date.parse(text(row, "check_in_next_at"));
    const steps = Math.floor((now.getTime() - was) / interval) + 1;
    const next = new Date(was + steps * interval).toISOString();
    db.prepare("UPDATE bots SET check_in_next_at = ? WHERE id = ?").run(next, text(row, "id"));
  }
}

/** The soonest follow-up or check-in after now, for the scheduler's timer. */
export function nextWakeAt(db: DatabaseSync, nowIso: string): string | null {
  const followUp = db
    .prepare("SELECT min(due_at) AS at FROM wakes WHERE state = 'waiting' AND kind = 'follow-up' AND due_at > ?")
    .get(nowIso);
  const checkIn = db
    .prepare(
      `SELECT min(check_in_next_at) AS at FROM bots
       WHERE archived_at IS NULL AND check_in_minutes IS NOT NULL AND check_in_next_at > ?`,
    )
    .get(nowIso);
  const times = [followUp, checkIn]
    .map((row) => (row === undefined ? null : textOrNull(row, "at")))
    .filter((at): at is string => at !== null);
  if (times.length === 0) return null;
  return times.reduce((soonest, at) => (at < soonest ? at : soonest));
}

function fireCheckIn(host: LoopHost, row: Row, now: Date): void {
  const botId = text(row, "id");
  const expected = text(row, "check_in_next_at");
  const next = new Date(now.getTime() + int(row, "check_in_minutes") * MINUTE_MS).toISOString();
  const nowIso = now.toISOString();
  const id = randomUUID();
  const fire = withTransaction(host.db, () => {
    const claimed = host.db
      .prepare("UPDATE bots SET check_in_next_at = ? WHERE id = ? AND check_in_next_at = ?")
      .run(next, botId, expected);
    if (Number(claimed.changes) === 0) return null;
    const conversationId = mainConversationOf(host.db, botId);
    if (conversationId === null) return null;
    const active = host.db
      .prepare("SELECT 1 FROM turns WHERE conversation_id = ? AND status = 'running' LIMIT 1")
      .get(conversationId);
    if (active !== undefined) return null;
    if (chainFor(host.db, conversationId).length === 0 && backgroundTarget(host.db) === null) return null;
    insertFired(host.db, id, botId, conversationId, "check-in", nowIso);
    return conversationId;
  });
  if (fire !== null) launchWake(host, id, fire, CHECK_IN_PROMPT);
}

function launchWake(host: LoopHost, wakeId: string, conversationId: string, prompt: string): void {
  try {
    const { turn } = startTurn(host, { conversationId, trigger: "wake", prompt });
    host.db.prepare("UPDATE wakes SET turn_id = ? WHERE id = ?").run(turn, wakeId);
  } catch {
    // The conversation is gone. The wake stays fired with no turn.
  }
}

function insertFired(
  db: DatabaseSync,
  id: string,
  botId: string,
  conversationId: string,
  kind: "check-in" | "greeting",
  nowIso: string,
): void {
  db.prepare(
    `INSERT INTO wakes (id, bot_id, conversation_id, kind, due_at, note, created_at, state, turn_id, source_turn_id)
     VALUES (?, ?, ?, ?, ?, NULL, ?, 'fired', NULL, NULL)`,
  ).run(id, botId, conversationId, kind, nowIso, nowIso);
}

function targetOf(
  db: DatabaseSync,
  caller: Caller,
  bot: string | undefined,
): { readonly botId: string; readonly conversationId: string } {
  if (caller.kind === "bot") {
    if (bot !== undefined && bot !== caller.botId) {
      throw new MethodError("forbidden", "a bot can only schedule its own follow-ups");
    }
    return { botId: caller.botId, conversationId: caller.conversationId };
  }
  if (bot === undefined) throw new MethodError("invalid_params", "name the bot");
  const live = db.prepare("SELECT 1 FROM bots WHERE id = ? AND archived_at IS NULL").get(bot);
  if (live === undefined) throw new MethodError("not_found", `no bot ${bot}`);
  const conversationId = mainConversationOf(db, bot);
  if (conversationId === null) throw new MethodError("not_found", `no main conversation for ${bot}`);
  return { botId: bot, conversationId };
}

function startedByWake(db: DatabaseSync, turnId: string): boolean {
  const row = db.prepare("SELECT trigger FROM turns WHERE id = ?").get(turnId);
  return row !== undefined && text(row, "trigger") === "wake";
}

function mainConversationOf(db: DatabaseSync, botId: string): string | null {
  const row = db
    .prepare("SELECT id FROM conversations WHERE bot_id = ? AND kind = 'main' ORDER BY created_at, id LIMIT 1")
    .get(botId);
  return row === undefined ? null : text(row, "id");
}

function readWake(db: DatabaseSync, id: string): Wake | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM wakes WHERE id = ?`).get(id);
  return row === undefined ? null : toWake(row);
}

function toWake(row: Row): Wake {
  const parsed = parse(wakeSchema, {
    id: text(row, "id"),
    bot: text(row, "bot_id"),
    conversation: text(row, "conversation_id"),
    kind: text(row, "kind"),
    dueAt: text(row, "due_at"),
    note: textOrNull(row, "note"),
    state: text(row, "state"),
    turn: textOrNull(row, "turn_id"),
    createdAt: text(row, "created_at"),
  });
  if (!parsed.ok) throw new Error("stored wake does not match the protocol");
  return parsed.value;
}
