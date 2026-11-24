import { randomUUID } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Worker } from "@chaeyn/maru-protocol";
import { clipText, insertMessage, updateStep, type StepData } from "../conversations/messages.js";
import { appendEvent, withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import {
  EMPTY_TRANSCRIPT,
  rowChanges,
  transcriptFollower,
  transcriptPlace,
  type RowChange,
  type StoredRow,
  type TranscriptFollower,
  type TranscriptPlace,
  type TranscriptState,
} from "../engines/index.js";
import type { LoopHost } from "../loop/engine.js";
import { claimStreamedAssistant, finishClaimedTurn } from "./stream.js";
import { armTranscriptWatch, closeTranscriptWatch, serializeFollow } from "./transcript-watch.js";
import { readWorker } from "./workers.js";

const HEAD_BYTES = 1024 * 1024;
const TICK_BYTES = 4 * 1024 * 1024;
const MISS_LIMIT = 150;
const NEWLINE = 0x0a;
const SUFFIX = ".jsonl";

export interface TranscriptHost extends LoopHost {
  readonly runEnv: NodeJS.ProcessEnv;
}

export interface TranscriptRun {
  readonly id: string;
  readonly startedAt: number;
}

interface Follow {
  readonly run: string;
  readonly path: string | null;
  readonly misses: number;
  readonly offset: number;
  readonly state: TranscriptState;
  readonly ids: readonly string[];
}

interface Appended {
  readonly text: string;
  readonly offset: number;
}

const follows = new WeakMap<DatabaseSync, Map<string, Follow>>();

export function transcriptMarker(runId: string): string {
  return `/${runId}/result.md`;
}

export function ownsTranscript(follower: TranscriptFollower, head: string, marker: string): boolean {
  const first = follower(EMPTY_TRANSCRIPT, head).rows.find((row) => row.kind === "user");
  return first !== undefined && first.text.includes(marker);
}

export function wholeLines(buffer: Buffer, full: boolean): Buffer {
  const end = buffer.lastIndexOf(NEWLINE);
  if (end >= 0) return buffer.subarray(0, end + 1);
  return full ? buffer : buffer.subarray(0, 0);
}

export async function readAppended(path: string, offset: number, limit = TICK_BYTES): Promise<Appended | null> {
  try {
    const handle = await open(path, "r");
    try {
      const length = Math.min(limit, (await handle.stat()).size - offset);
      if (length <= 0) return null;
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      const lines = wholeLines(buffer.subarray(0, bytesRead), bytesRead === limit);
      if (lines.length === 0) return null;
      return { text: lines.toString("utf8"), offset: offset + lines.length };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function recentTranscripts(dir: string, depth: number, since: number): Promise<readonly string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const found: string[] = [];
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (depth > 0) {
        if (entry.isDirectory()) found.push(...(await recentTranscripts(path, depth - 1, since)));
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(SUFFIX)) continue;
      if (await modifiedSince(path, since)) found.push(path);
    }
    return found;
  } catch {
    return [];
  }
}

export async function findTranscript(
  place: TranscriptPlace,
  follower: TranscriptFollower,
  run: TranscriptRun,
): Promise<string | null> {
  const marker = transcriptMarker(run.id);
  for (const path of await recentTranscripts(place.root, place.depth, run.startedAt)) {
    const head = await readAppended(path, 0, HEAD_BYTES);
    if (head !== null && ownsTranscript(follower, head.text, marker)) return path;
  }
  return null;
}

export function followWorkerTranscript(
  host: TranscriptHost,
  worker: Worker,
  locate: () => Promise<TranscriptRun | null>,
): Promise<void> {
  return serializeFollow(host.db, worker.id, () => followOnce(host, worker, locate));
}

async function followOnce(host: TranscriptHost, worker: Worker, locate: () => Promise<TranscriptRun | null>): Promise<void> {
  const follower = transcriptFollower(worker.engine);
  const place = transcriptPlace(worker.engine, host.runEnv);
  if (follower === null || place === null || worker.tmux === null) return;
  const known = followOf(host.db, worker, worker.tmux);
  const follow = known.path === null ? await locateTranscript(known, place, follower, locate) : known;
  remember(host.db, worker.id, follow);
  if (follow.path === null) return;
  armTranscriptWatch(host.db, worker.id, follow.path, () => followWorkerTranscript(host, worker, locate));
  const appended = await readAppended(follow.path, follow.offset);
  if (appended === null) return;
  const state = follower(follow.state, appended.text);
  const ids = storeTranscriptRows(host, worker.id, follow.run, follow.ids, rowChanges(follow.state.rows, state.rows, follow.ids.length));
  remember(host.db, worker.id, { ...follow, offset: appended.offset, state, ids });
}

export function transcriptTurnEnded(db: DatabaseSync, workerId: string): boolean {
  return follows.get(db)?.get(workerId)?.state.turnEnded === true;
}

export function forgetTranscript(db: DatabaseSync, workerId: string): void {
  follows.get(db)?.delete(workerId);
  closeTranscriptWatch(db, workerId);
}

async function modifiedSince(path: string, since: number): Promise<boolean> {
  try {
    return (await stat(path)).mtimeMs >= since;
  } catch {
    return false;
  }
}

async function locateTranscript(
  follow: Follow,
  place: TranscriptPlace,
  follower: TranscriptFollower,
  locate: () => Promise<TranscriptRun | null>,
): Promise<Follow> {
  if (follow.misses >= MISS_LIMIT) return follow;
  const run = await locate();
  if (run === null) return follow;
  const path = await findTranscript(place, follower, run);
  return path === null ? { ...follow, misses: follow.misses + 1 } : { ...follow, path };
}

function followOf(db: DatabaseSync, worker: Worker, run: string): Follow {
  const current = follows.get(db)?.get(worker.id);
  if (current !== undefined && current.run === run) return current;
  return { run, path: null, misses: 0, offset: 0, state: EMPTY_TRANSCRIPT, ids: storedIds(db, worker.transcript, run) };
}

function remember(db: DatabaseSync, workerId: string, follow: Follow): void {
  const known = follows.get(db) ?? new Map<string, Follow>();
  follows.set(db, known);
  known.set(workerId, follow);
}

function storedIds(db: DatabaseSync, conversationId: string | null, run: string): readonly string[] {
  if (conversationId === null) return [];
  const rows = db
    .prepare(
      `SELECT id FROM messages
       WHERE conversation_id = ? AND json_extract(data, '$.extra.run') = ?
       ORDER BY seq`,
    )
    .all(conversationId, run);
  return rows.map((row) => text(row, "id"));
}

/** Stores reduced rows from a joined device. The ids already stored for this run are read again, so a second pull does not insert them twice. */
export function relayTranscriptRows(host: LoopHost, workerId: string, run: string, changes: readonly RowChange[]): void {
  if (changes.length === 0) return;
  const worker = readWorker(host.db, workerId);
  if (worker === null) return;
  storeTranscriptRows(host, workerId, run, storedIds(host.db, worker.transcript, run), changes);
}

export function storeTranscriptRows(
  host: LoopHost,
  workerId: string,
  run: string,
  stored: readonly string[],
  changes: readonly RowChange[],
): readonly string[] {
  if (changes.length === 0) return stored;
  const ids = withTransaction(host.db, () => {
    const worker = readWorker(host.db, workerId);
    if (worker === null) return stored;
    const now = host.now().toISOString();
    const conversationId = worker.transcript ?? openConversation(host.db, worker, now);
    const next = [...stored];
    for (const change of changes) {
      const id = change.type === "insert" ? randomUUID() : next[change.index];
      if (id === undefined) continue;
      if (change.type === "insert") {
        const claimed = change.row.kind === "assistant" ? claimStreamedAssistant(host.db, workerId, clipText(change.row.text)) : null;
        const messageId = claimed?.messageId ?? id;
        insertRow(host.db, messageId, conversationId, run, change.row, now, claimed?.turnId ?? null);
        if (claimed !== null) finishClaimedTurn(host.db, claimed.turnId, now);
        next.push(messageId);
        appendEvent(host.db, { type: "message", ref: messageId, createdAt: now });
      } else if (change.row.kind === "step") {
        updateStep(host.db, id, stepOf(change.row, run));
        appendEvent(host.db, { type: "message", ref: id, createdAt: now });
      }
    }
    return next;
  });
  host.hub.flush();
  return ids;
}

function openConversation(db: DatabaseSync, worker: Worker, now: string): string {
  const id = randomUUID();
  db.prepare("INSERT INTO conversations (id, bot_id, kind, title, created_at) VALUES (?, ?, 'worker', ?, ?)").run(
    id,
    worker.bot,
    worker.title,
    now,
  );
  db.prepare("UPDATE workers SET transcript_conversation_id = ?, updated_at = ? WHERE id = ?").run(id, now, worker.id);
  appendEvent(db, { type: "conversation", ref: id, createdAt: now });
  appendEvent(db, { type: "worker", ref: worker.id, createdAt: now });
  return id;
}

function stepOf(row: Extract<StoredRow, { kind: "step" }>, run: string): StepData {
  return {
    tool: row.tool,
    status: row.status,
    summary: row.summary,
    narration: null,
    callId: row.callId,
    arguments: "{}",
    batch: row.callId,
    extra: { run },
  };
}

function insertRow(
  db: DatabaseSync,
  id: string,
  conversationId: string,
  run: string,
  row: StoredRow,
  now: string,
  turnId: string | null,
): void {
  insertMessage(db, {
    id,
    conversationId,
    kind: row.kind,
    authorBotId: null,
    turnId,
    text: clipText(row.kind === "step" ? row.summary : row.text),
    data: row.kind === "step" ? stepOf(row, run) : { extra: { run } },
    createdAt: now,
    unread: false,
  });
}
