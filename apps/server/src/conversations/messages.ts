import type { DatabaseSync } from "node:sqlite";
import {
  attempt,
  chainEntry,
  CONNECTION_STATES,
  message,
  parse,
  turn,
  type Attempt,
  type Attachment,
  type ConnectionState,
  type Message,
  type Schema,
  type Turn,
} from "@chaeyn/maru-protocol";
import { appendEvent, newestSeq, withTransaction } from "../db/database.js";
import { int, json, text, textOrNull, type Row } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import { recountUnread } from "./read.js";

/** Default `conversation.read` page. A client asks for more with `before`. */
export const PAGE_LIMIT = 50;

const MESSAGE_COLUMNS =
  "id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, replaced_by, created_at";

const TURN_COLUMNS = `id, conversation_id, trigger, status, queued, status_text, started_at, ended_at,
  attempts, error, partial_message_id, partial_text`;

const STEP_STATUSES = ["running", "done", "failed", "denied"] as const;
type StepStatus = (typeof STEP_STATUSES)[number];

/** Fields the protocol step does not carry, kept so the next request can echo the call. */
export interface StepData {
  readonly tool: string;
  readonly status: StepStatus;
  readonly summary: string;
  readonly narration: string | null;
  readonly callId: string;
  readonly arguments: string;
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly batch: string;
  /** `responses` only. `done.output` from the model call that produced this step. */
  readonly output?: readonly unknown[];
  /** Set once the tool has a stored result. A missing result has not run to completion. */
  readonly result?: string;
  readonly worker?: string;
}

export interface StoredMessage {
  readonly message: Message;
  /** Assistant text turns on `responses`: `done.output` to send back as input. */
  readonly output: readonly unknown[] | null;
  readonly step: StepData | null;
}

export interface NewMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly kind: "user" | "assistant" | "step" | "event" | "card" | "progress" | "file" | "connect";
  readonly authorBotId: string | null;
  readonly turnId: string | null;
  readonly text: string;
  readonly data: unknown;
  readonly createdAt: string;
  /** Assistant replies and cards count toward unread. Steps, events, and progress do not. */
  readonly unread: boolean;
}

/**
 * Insert one message at the next per-conversation `seq`. A row the sidebar
 * shows (not a step) changes the conversation's `lastAt` and `preview`, and an
 * unread row its count, so this stores the `conversation` event; the caller
 * stores the `message` event. The caller holds the write transaction.
 */
export function insertMessage(db: DatabaseSync, input: NewMessage): Message {
  const seq = nextSeq(db, input.conversationId);
  db.prepare(
    `INSERT INTO messages (
      id, conversation_id, seq, kind, author_bot_id, text, data, turn_id, replaced_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
  ).run(
    input.id,
    input.conversationId,
    seq,
    input.kind,
    input.authorBotId,
    input.text,
    JSON.stringify(input.data),
    input.turnId,
    input.createdAt,
  );
  if (input.unread) recountUnread(db, input.conversationId);
  if (input.kind !== "step") appendEvent(db, { type: "conversation", ref: input.conversationId, createdAt: input.createdAt });
  const stored = readProtocolMessage(db, input.id);
  if (stored === null) throw new Error("message insert did not return a row");
  return stored;
}

export function updateStep(db: DatabaseSync, id: string, step: StepData): void {
  const summary = clipText(step.summary);
  db.prepare("UPDATE messages SET text = ?, data = ? WHERE id = ?").run(summary, JSON.stringify({ ...step, summary }), id);
}

export function readProtocolMessage(db: DatabaseSync, id: string): Message | null {
  const row = db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`).get(id);
  return row === undefined ? null : toMessage(row);
}

export function readProtocolTurn(db: DatabaseSync, id: string): Turn | null {
  const row = db.prepare(`SELECT ${TURN_COLUMNS} FROM turns WHERE id = ?`).get(id);
  return row === undefined ? null : toTurn(row);
}

/** Messages of one conversation, oldest first, skipping rows an edit replaced. */
export function listStoredMessages(db: DatabaseSync, conversationId: string): StoredMessage[] {
  return db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM messages
       WHERE conversation_id = ? AND replaced_by IS NULL
       ORDER BY seq ASC`,
    )
    .all(conversationId)
    .map((row) => toStored(row));
}

export interface ReadPage {
  readonly eventSeq: number;
  readonly messages: Message[];
  readonly turns: Turn[];
  readonly more: boolean;
}

/**
 * The newest page, or the page before a message `seq`.
 * Rows inside the page are oldest-first. `eventSeq` is the server log the
 * page is current to: a client applies events after it and draws a reply once.
 */
export function readConversationPage(
  db: DatabaseSync,
  params: { readonly conversation: string; readonly before?: number; readonly limit?: number },
): ReadPage {
  return withTransaction(db, () => {
    const exists = db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(params.conversation);
    if (exists === undefined) throw new MethodError("not_found", `no conversation ${params.conversation}`);
    const eventSeq = newestSeq(db);
    const limit = pageLimit(params.limit);
    const before = params.before ?? null;
    const rows = db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM (
          SELECT ${MESSAGE_COLUMNS} FROM messages
          WHERE conversation_id = ? AND (? IS NULL OR seq < ?)
          ORDER BY seq DESC
          LIMIT ?
        ) ORDER BY seq ASC`,
      )
      .all(params.conversation, before, before, limit);
    const messages = rows.map((row) => toMessage(row));
    const oldest = messages[0]?.seq;
    const more =
      oldest === undefined
        ? false
        : db.prepare("SELECT 1 FROM messages WHERE conversation_id = ? AND seq < ? LIMIT 1").get(params.conversation, oldest) !==
          undefined;
    return { eventSeq, messages, turns: turnsFor(db, params.conversation, messages), more };
  });
}

function turnsFor(db: DatabaseSync, conversationId: string, messages: readonly Message[]): Turn[] {
  const ids = new Set<string>();
  for (const item of messages) {
    if (item.turn !== null) ids.add(item.turn);
  }
  const running = db.prepare("SELECT id FROM turns WHERE conversation_id = ? AND status = 'running'").all(conversationId);
  for (const row of running) ids.add(text(row, "id"));
  const turns: Turn[] = [];
  for (const id of ids) {
    const item = readProtocolTurn(db, id);
    if (item !== null) turns.push(item);
  }
  turns.sort((left, right) => {
    if (left.startedAt !== right.startedAt) return left.startedAt < right.startedAt ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return turns;
}

function nextSeq(db: DatabaseSync, conversationId: string): number {
  const row = db.prepare("SELECT coalesce(max(seq), 0) AS seq FROM messages WHERE conversation_id = ?").get(conversationId);
  const seq = row?.seq;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) throw new Error("message seq is not an integer");
  return seq + 1;
}

function pageLimit(value: number | undefined): number {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) return PAGE_LIMIT;
  if (value > 500) return 500;
  return value;
}

function toStored(row: Row): StoredMessage {
  const protocol = toMessage(row);
  const data = parseData(row);
  if (protocol.kind === "step") {
    return { message: protocol, output: null, step: stepData(data) };
  }
  const output = protocol.kind === "assistant" ? arrayOrNull(data["output"]) : null;
  return { message: protocol, output, step: null };
}

function toMessage(row: Row): Message {
  const kind = text(row, "kind");
  const common = {
    id: text(row, "id"),
    conversation: text(row, "conversation_id"),
    seq: int(row, "seq"),
    turn: textOrNull(row, "turn_id"),
    createdAt: text(row, "created_at"),
    replaced: textOrNull(row, "replaced_by") !== null,
  };
  const body = textOrNull(row, "text") ?? "";
  const data = parseData(row);
  let value: Message;
  switch (kind) {
    case "user": {
      const replyTo = stringOrNull(data["replyTo"]);
      value = {
        ...common,
        kind: "user",
        text: body,
        attachments: attachmentsOf(data["attachments"]),
        ...(replyTo === null ? {} : { replyTo }),
      };
      break;
    }
    case "assistant":
    case "progress":
    case "file":
      value = {
        ...common,
        kind: "assistant",
        text: body,
        post: postOf(kind === "assistant" ? data["post"] : kind),
        attachments: attachmentsOf(data["attachments"]),
        model: modelOf(data["model"]),
      };
      break;
    case "step": {
      const step = stepData(data);
      value = {
        ...common,
        kind: "step",
        tool: clipLabel(step.tool),
        status: step.status,
        summary: step.summary,
        narration: step.narration,
        ...(step.worker === undefined ? {} : { worker: step.worker }),
      };
      break;
    }
    case "event":
      value = { ...common, kind: "event", type: clipLabel(stringField(data, "type", "event")), text: body };
      break;
    case "card": {
      const routineName = stringOrNull(data["routineName"]);
      const error = cardError(data["error"]);
      value = {
        ...common,
        kind: "card",
        text: body,
        routine: stringOrNull(data["routine"]),
        ...(routineName === null ? {} : { routineName }),
        ...(error === null ? {} : { error }),
      };
      break;
    }
    case "connect":
      value = {
        ...common,
        kind: "connect",
        text: body,
        plugin: stringOrNull(data["plugin"]),
        connector: stringOrNull(data["connector"]),
        label: stringOrNull(data["label"]),
        reason: connectReason(data["reason"]),
        state: connectState(data["state"]),
      };
      break;
    default:
      throw new Error(`unknown message kind ${kind}`);
  }
  return check(message, value, "message");
}

function toTurn(row: Row): Turn {
  const status = text(row, "status");
  const queued = int(row, "queued") === 1;
  const state = queued && status === "running" ? "queued" : status;
  const partialId = textOrNull(row, "partial_message_id");
  const partialText = textOrNull(row, "partial_text");
  const attempts = attemptsOf(json(row, "attempts"));
  const value: Turn = {
    id: text(row, "id"),
    conversation: text(row, "conversation_id"),
    trigger: triggerOf(text(row, "trigger")),
    state: stateOf(state),
    status: textOrNull(row, "status_text"),
    attempts,
    partial: partialId !== null && partialText !== null ? { message: partialId, text: partialText } : null,
    startedAt: text(row, "started_at"),
    endedAt: textOrNull(row, "ended_at"),
  };
  return check(turn, value, "turn");
}

function attemptsOf(value: unknown): Attempt[] {
  if (!Array.isArray(value)) throw new Error("stored attempts are not an array");
  return value.map((item) => check(attempt, item, "attempt"));
}

function stepData(data: Readonly<Record<string, unknown>>): StepData {
  const status = data["status"];
  const stepStatus: StepStatus = STEP_STATUSES.find((item) => item === status) ?? "failed";
  const extra = recordOrNull(data["extra"]);
  const output = arrayOrNull(data["output"]);
  const result = data["result"];
  const worker = stringOrNull(data["worker"]);
  return {
    tool: stringField(data, "tool", "tool"),
    status: stepStatus,
    summary: typeof data["summary"] === "string" ? data["summary"] : "",
    narration: typeof data["narration"] === "string" && data["narration"].length > 0 ? data["narration"] : null,
    callId: stringField(data, "callId", "call"),
    arguments: typeof data["arguments"] === "string" && data["arguments"].length > 0 ? data["arguments"] : "{}",
    ...(extra === null ? {} : { extra }),
    batch: stringField(data, "batch", "batch"),
    ...(output === null ? {} : { output }),
    ...(typeof result === "string" ? { result } : {}),
    ...(worker === null ? {} : { worker }),
  };
}

function parseData(row: Row): Record<string, unknown> {
  const raw = textOrNull(row, "data");
  if (raw === null) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`stored message ${text(row, "id")} data is not JSON`);
  }
  return recordOrNull(value) ?? {};
}

function attachmentsOf(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  const attachments: Attachment[] = [];
  for (const item of value) {
    const record = recordOrNull(item);
    if (record === null) continue;
    const media = record["media"];
    const name = record["name"];
    const type = record["type"];
    const size = record["size"];
    if (typeof media !== "string" || typeof name !== "string" || typeof type !== "string" || typeof size !== "number") continue;
    attachments.push({ media, name, type, size });
  }
  return attachments;
}

function modelOf(value: unknown): { readonly account: string; readonly model: string } | null {
  if (value === null || value === undefined) return null;
  return check(chainEntry, value, "model");
}

function postOf(value: unknown): "reply" | "progress" | "file" {
  if (value === "progress" || value === "file") return value;
  return "reply";
}

function triggerOf(value: string): Turn["trigger"] {
  if (
    value === "user" ||
    value === "worker" ||
    value === "bot" ||
    value === "routine" ||
    value === "retry" ||
    value === "connect"
  ) {
    return value;
  }
  throw new Error(`unknown turn trigger ${value}`);
}

function connectReason(value: unknown): "install" | "sign-in" | "permission" {
  if (value === "install" || value === "sign-in" || value === "permission") return value;
  throw new Error(`unknown connect reason`);
}

function connectState(value: unknown): ConnectionState {
  const found = CONNECTION_STATES.find((state) => state === value);
  if (found === undefined) throw new Error(`unknown connect state`);
  return found;
}

function stateOf(value: string): Turn["state"] {
  if (
    value === "queued" ||
    value === "running" ||
    value === "done" ||
    value === "error" ||
    value === "stopped" ||
    value === "interrupted"
  ) {
    return value;
  }
  throw new Error(`unknown turn state ${value}`);
}

function stringField(data: Readonly<Record<string, unknown>>, key: string, fallback: string): string {
  const value = data[key];
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function arrayOrNull(value: unknown): readonly unknown[] | null {
  return Array.isArray(value) && value.length > 0 ? value : null;
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function cardError(value: unknown): { readonly code: string; readonly message: string } | null {
  const record = recordOrNull(value);
  if (record === null) return null;
  const code = stringOrNull(record["code"]);
  const message = stringOrNull(record["message"]);
  if (code === null || message === null) return null;
  return { code, message };
}

function check<T>(schema: Schema<T>, value: unknown, label: string): T {
  const parsed = parse(schema, value);
  if (!parsed.ok) {
    const issue = parsed.issues[0];
    throw new Error(
      `stored ${label} does not match the protocol${issue === undefined ? "" : `: ${issue.path} ${issue.message}`}`,
    );
  }
  return parsed.value;
}

/** Protocol strings stop at a million characters. A longer model reply is cut. */
export function clipText(value: string): string {
  if (value.length <= 1_000_000) return value;
  return `${value.slice(0, 999_999)}…`;
}

function clipLabel(value: string): string {
  const clipped = value.length <= 200 ? value : value.slice(0, 200);
  return clipped.length > 0 ? clipped : "tool";
}
