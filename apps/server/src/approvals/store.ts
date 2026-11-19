import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Approval } from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { text, textOrNull, type Row } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import type { Hub } from "../protocol/hub.js";
import { Cancelled } from "../providers/index.js";
import { writeAudit } from "./audit.js";
import { APPROVAL_TTL_MS, listenTurnEnd } from "./token.js";

export const WAITING_STATUS = "Waiting for approval";

export type ApprovalAnswer = "allow" | "deny" | "expire";

export interface ApprovalRequest {
  readonly db: DatabaseSync;
  readonly hub: Hub;
  readonly now: string;
  readonly botId: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly tool: string;
  readonly summary: string;
  readonly detail: string;
  readonly actor: string;
  readonly signal?: AbortSignal;
  readonly binding?: string;
}

interface Settler {
  allow(): void;
  deny(): void;
  expire(): void;
}

const waiters = new Map<string, Settler>();

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted;
}

export function requestApproval(input: ApprovalRequest): Promise<ApprovalAnswer> {
  const signal = input.signal;
  if (isAborted(signal)) return Promise.reject(new Cancelled());
  const id = randomUUID();
  const expiresAt = new Date(Date.parse(input.now) + APPROVAL_TTL_MS).toISOString();
  let resolveAnswer: (answer: ApprovalAnswer) => void = () => undefined;
  const promise = new Promise<ApprovalAnswer>((resolve) => {
    resolveAnswer = resolve;
  });

  let settled = false;
  const finish = (run: () => void): void => {
    if (settled) return;
    settled = true;
    waiters.delete(id);
    run();
  };
  const settler: Settler = {
    allow: () => {
      finish(() => {
        resolveAnswer("allow");
      });
    },
    deny: () => {
      finish(() => {
        resolveAnswer("deny");
      });
    },
    expire: () => {
      finish(() => {
        resolveAnswer("expire");
      });
    },
  };
  waiters.set(id, settler);

  const onStop = (): void => {
    conclude(input.db, input.hub, id, "deny", input.botId, new Date().toISOString(), `bot:${input.botId}`, "tool.deny");
  };
  let stopListening = (): void => undefined;
  const onAbort = (): void => {
    onStop();
  };

  const delay = Math.max(0, Date.parse(expiresAt) - Date.now());
  const timer = setTimeout(() => {
    try {
      expireDue(input.db, input.hub, new Date().toISOString());
    } catch (error) {
      if (!databaseClosed(error)) throw error;
    }
  }, delay);
  timer.unref();

  try {
    withTransaction(input.db, () => {
      input.db
        .prepare(
          `INSERT INTO approvals (
            id, bot_id, conversation_id, tool, summary, detail, status, expires_at, decided_by, decided_at, binding
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL, ?)`,
        )
        .run(
          id,
          input.botId,
          input.conversationId,
          clipTool(input.tool),
          clipSummary(input.summary),
          clipDetail(input.detail),
          expiresAt,
          input.binding ?? null,
        );
      appendEvent(input.db, { type: "approval", ref: id, createdAt: input.now });
      writeAudit(input.db, input.now, input.actor, "tool.ask", `${id} ${clipTool(input.tool)}`);
    });
  } catch (error) {
    clearTimeout(timer);
    stopListening();
    signal?.removeEventListener("abort", onAbort);
    waiters.delete(id);
    throw error;
  }

  stopListening = listenTurnEnd(input.turnId, onStop);
  signal?.addEventListener("abort", onAbort, { once: true });
  if (isAborted(signal)) onStop();
  markWaiting(input.db, input.hub, input.turnId, input.now, true);
  input.hub.flush();

  return promise.finally(() => {
    clearTimeout(timer);
    stopListening();
    signal?.removeEventListener("abort", onAbort);
    markWaiting(input.db, input.hub, input.turnId, input.now, false);
  });
}

export function listApprovals(db: DatabaseSync, hub: Hub, now: string): Approval[] {
  expireDue(db, hub, now);
  return db
    .prepare("SELECT * FROM approvals ORDER BY expires_at, id")
    .all()
    .map((row) => toApproval(row));
}

export function resolveApproval(
  db: DatabaseSync,
  hub: Hub,
  id: string,
  decision: "allow-once" | "deny",
  decidedBy: string,
  actor: string,
  now: string,
): Approval {
  const existing = readRow(db, id);
  if (existing === null) throw new MethodError("not_found", `no approval ${id}`);
  if (text(existing, "status") !== "pending") return toApproval(existing);
  conclude(db, hub, id, decision, decidedBy, now, actor, decision === "allow-once" ? "tool.allow-once" : "tool.deny");
  const stored = readRow(db, id);
  if (stored === null) throw new MethodError("not_found", `no approval ${id}`);
  if (text(stored, "status") === "pending") throw new MethodError("unavailable", "the approval could not be saved");
  return toApproval(stored);
}

export function expireDue(db: DatabaseSync, hub: Hub, now: string): number {
  const due = db.prepare("SELECT id, bot_id, tool FROM approvals WHERE status = 'pending' AND expires_at <= ?").all(now);
  let count = 0;
  for (const row of due) {
    const id = text(row, "id");
    const botId = text(row, "bot_id");
    const tool = text(row, "tool");
    if (conclude(db, hub, id, "deny", null, now, `bot:${botId}`, "tool.expire", `${id} ${tool}`)) count += 1;
  }
  return count;
}

export function denyAllPending(db: DatabaseSync, now: string): number {
  const rows = db.prepare("SELECT id, bot_id, tool FROM approvals WHERE status = 'pending'").all();
  let count = 0;
  for (const row of rows) {
    const id = text(row, "id");
    const botId = text(row, "bot_id");
    const tool = text(row, "tool");
    if (conclude(db, null, id, "deny", botId, now, `bot:${botId}`, "tool.deny", `${id} ${tool}`)) count += 1;
  }
  return count;
}

export function readApproval(db: DatabaseSync, id: string): Approval | null {
  const row = readRow(db, id);
  return row === null ? null : toApproval(row);
}

function conclude(
  db: DatabaseSync,
  hub: Hub | null,
  id: string,
  decision: "allow-once" | "deny",
  decidedBy: string | null,
  now: string,
  actor: string,
  action: string,
  target?: string,
): boolean {
  let won: boolean;
  try {
    won = withTransaction(db, () => {
      const updated = db
        .prepare(
          "UPDATE approvals SET status = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
        )
        .run(decision, decidedBy, now, id);
      if (Number(updated.changes) === 0) return false;
      appendEvent(db, { type: "approval", ref: id, createdAt: now });
      const tool = target ?? auditTarget(db, id);
      writeAudit(db, now, actor, action, tool);
      return true;
    });
  } catch {
    return false;
  }
  if (!won) return false;
  const waiter = waiters.get(id);
  if (decision === "allow-once") waiter?.allow();
  else if (decidedBy === null) waiter?.expire();
  else waiter?.deny();
  hub?.flush();
  return true;
}

function auditTarget(db: DatabaseSync, id: string): string {
  const row = readRow(db, id);
  if (row === null) return id;
  return `${id} ${text(row, "tool")}`;
}

function readRow(db: DatabaseSync, id: string): Row | null {
  const row = db.prepare("SELECT * FROM approvals WHERE id = ?").get(id);
  return row === undefined ? null : row;
}

function toApproval(row: Row): Approval {
  const status = text(row, "status");
  const decidedBy = textOrNull(row, "decided_by");
  let state: Approval["state"];
  if (status === "pending") state = "pending";
  else if (status === "allow-once") state = "allowed";
  else if (status === "deny" && decidedBy === null) state = "expired";
  else state = "denied";
  return {
    id: text(row, "id"),
    bot: text(row, "bot_id"),
    conversation: text(row, "conversation_id"),
    tool: clipTool(text(row, "tool")),
    summary: text(row, "summary"),
    detail: textOrNull(row, "detail") ?? "",
    expiresAt: text(row, "expires_at"),
    state,
    decidedBy,
    decidedAt: textOrNull(row, "decided_at"),
  };
}

function markWaiting(db: DatabaseSync, hub: Hub, turnId: string, now: string, waiting: boolean): void {
  let wrote: boolean;
  try {
    wrote = withTransaction(db, () => {
      const updated = waiting
        ? db.prepare("UPDATE turns SET status_text = ? WHERE id = ? AND status = 'running'").run(WAITING_STATUS, turnId)
        : db
            .prepare("UPDATE turns SET status_text = NULL WHERE id = ? AND status = 'running' AND status_text = ?")
            .run(turnId, WAITING_STATUS);
      if (Number(updated.changes) === 0) return false;
      appendEvent(db, { type: "turn", ref: turnId, createdAt: now });
      return true;
    });
  } catch {
    return;
  }
  if (wrote) hub.flush();
}

function databaseClosed(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_INVALID_STATE" && error.message === "database is not open";
}

function clipTool(value: string): string {
  const clipped = value.slice(0, 200);
  return clipped.length > 0 ? clipped : "tool";
}

function clipSummary(value: string): string {
  const line = value.split("\n")[0] ?? "";
  const clipped = line.slice(0, 500);
  return clipped.length > 0 ? clipped : "Approval";
}

function clipDetail(value: string): string {
  return value.slice(0, 4000);
}
