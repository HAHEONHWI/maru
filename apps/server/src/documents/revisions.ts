import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { loadDocumentDoc } from "./docs.js";
import { readDocumentRow, readDocumentUpdates } from "./record.js";

/** Author `maru artifact write` sends on `document.push`. A push with no author stores no revision. */
export const DOCUMENT_WRITE_AUTHOR = "local";

const DAY_MS = 24 * 60 * 60 * 1000;
const CONTEXT = 48;

export interface StoredRevision {
  readonly id: string;
  readonly author: string;
  readonly created: string;
  readonly body: string;
  readonly props: unknown;
}

interface RevisionInput {
  readonly documentId: string;
  readonly body: string;
  readonly props: string;
  readonly author: string;
  readonly at: string;
  /** `document_updates.seq` of the write this snapshot precedes. The id is `rev-<writeSeq>`. */
  readonly writeSeq: number;
}

interface Span {
  readonly start: number;
  readonly oldMid: string;
  readonly newMid: string;
  readonly prefix: string;
  readonly suffix: string;
}

/**
 * Store the body and props from before an agent, bot, or import write.
 * Callers that already hold a transaction commit with their write.
 * The id records `writeSeq` so revert can tell that write from later typing.
 */
export function storeDocumentRevision(db: DatabaseSync, input: RevisionInput): string {
  if (input.author.length === 0) throw new Error("revision author is empty");
  const id = `rev-${String(input.writeSeq)}`;
  db.prepare(
    `INSERT INTO document_revisions (id, document, body, props, author, created) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.documentId, input.body, input.props, input.author, input.at);
  return id;
}

export function listDocumentRevisions(db: DatabaseSync, documentId: string): StoredRevision[] {
  const rows = db
    .prepare(
      `SELECT id, author, created, body, props FROM document_revisions
       WHERE document = ? ORDER BY created DESC, id DESC LIMIT 10000`,
    )
    .all(documentId);
  return rows.map((row) => ({
    id: text(row, "id"),
    author: text(row, "author"),
    created: text(row, "created"),
    body: text(row, "body"),
    props: JSON.parse(text(row, "props")) as unknown,
  }));
}

export function readDocumentRevision(db: DatabaseSync, documentId: string, revisionId: string): StoredRevision | null {
  const row = db
    .prepare(`SELECT id, author, created, body, props FROM document_revisions WHERE document = ? AND id = ?`)
    .get(documentId, revisionId);
  if (row === undefined) return null;
  return {
    id: text(row, "id"),
    author: text(row, "author"),
    created: text(row, "created"),
    body: text(row, "body"),
    props: JSON.parse(text(row, "props")) as unknown,
  };
}

/** Delete revisions older than `days`. Returns how many rows went away. */
export function trimDocumentRevisions(db: DatabaseSync, now: Date, days = 30): number {
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString();
  return withTransaction(db, () => {
    const deleted = db.prepare("DELETE FROM document_revisions WHERE created <= ?").run(cutoff);
    return Number(deleted.changes);
  });
}

/** The oldest write a revision still points at, so compaction can leave that update in place. */
export function keptUpdateSeq(db: DatabaseSync, documentId: string): number | null {
  const rows = db.prepare("SELECT id FROM document_revisions WHERE document = ?").all(documentId);
  let oldest: number | null = null;
  for (const row of rows) {
    const seq = revisionWriteSeq(text(row, "id"));
    if (seq === null) continue;
    if (oldest === null || seq < oldest) oldest = seq;
  }
  return oldest;
}

export function revisionWriteSeq(id: string): number | null {
  const match = /^rev-(\d+)$/.exec(id);
  if (match === null) return null;
  const seq = Number(match[1]);
  if (!Number.isSafeInteger(seq)) return null;
  return seq;
}

/**
 * The body just after the write this revision stored, or null when that update
 * was compacted away and the span can no longer be separated from later typing.
 */
export function bodyAfterWrite(db: DatabaseSync, documentId: string, revisionId: string): string | null {
  const seq = revisionWriteSeq(revisionId);
  if (seq === null) return null;
  const row = readDocumentRow(db, documentId);
  if (row === null) return null;
  const updates = readDocumentUpdates(db, documentId);
  const write = updates.find((update) => update.seq === seq);
  if (write === undefined) return null;
  const prior = updates.filter((update) => update.seq < seq).map((update) => update.bytes);
  const doc = loadDocumentDoc(row.ystate, prior);
  Y.applyUpdate(doc, write.bytes);
  return doc.getText("body").toJSON();
}

/**
 * The body after undoing the write from `before` to `after`.
 * Typing in `current` that sits outside that write's span is kept.
 * `after` null means the write can no longer be located, so the result is `before`.
 */
export function textAfterRevert(before: string, after: string | null, current: string): string {
  if (after === null) return before;
  if (before === after) return current;
  if (current === after) return before;
  const span = changedSpan(before, after);
  const range = replacementRange(current, span);
  if (range === null) return before;
  return current.slice(0, range.start) + span.oldMid + current.slice(range.end);
}

function changedSpan(before: string, after: string): Span {
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  return {
    start,
    oldMid: before.slice(start, before.length - end),
    newMid: after.slice(start, after.length - end),
    prefix: after.slice(0, start),
    suffix: end === 0 ? "" : after.slice(after.length - end),
  };
}

function replacementRange(current: string, span: Span): { start: number; end: number } | null {
  if (span.newMid.length > 0) {
    const at = findMid(current, span);
    if (at !== null) return { start: at, end: at + span.newMid.length };
  }
  return findByAnchors(current, span);
}

function findMid(current: string, span: Span): number | null {
  const needle = span.newMid;
  let from = 0;
  let bestAt = -1;
  let bestScore = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  while (from <= current.length - needle.length) {
    const at = current.indexOf(needle, from);
    if (at < 0) break;
    const score = contextScore(current, at, span);
    const distance = Math.abs(at - span.start);
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      bestScore = score;
      bestAt = at;
      bestDistance = distance;
    }
    from = at + 1;
  }
  return bestAt < 0 ? null : bestAt;
}

function contextScore(current: string, at: number, span: Span): number {
  let score = 0;
  const { prefix, suffix, newMid } = span;
  for (let index = 1; index <= CONTEXT && index <= prefix.length; index += 1) {
    const left = current[at - index];
    if (left === undefined || left !== prefix[prefix.length - index]) break;
    score += 1;
  }
  for (let index = 0; index < CONTEXT && index < suffix.length; index += 1) {
    const right = current[at + newMid.length + index];
    if (right === undefined || right !== suffix[index]) break;
    score += 1;
  }
  return score;
}

function findByAnchors(current: string, span: Span): { start: number; end: number } | null {
  const { prefix, suffix } = span;
  if (prefix.length === 0 && suffix.length === 0) return { start: 0, end: current.length };
  if (prefix.length > 0 && suffix.length > 0) {
    const glued = closest(current, prefix + suffix, span.start);
    if (glued >= 0) return { start: glued + prefix.length, end: glued + prefix.length };
    const suffixAt = closest(current, suffix, span.start + prefix.length);
    if (suffixAt < 0) return null;
    const prefixAt = current.lastIndexOf(prefix, Math.max(0, suffixAt - 1));
    if (prefixAt < 0) return { start: suffixAt, end: suffixAt };
    const start = prefixAt + prefix.length;
    if (start > suffixAt) return { start: suffixAt, end: suffixAt };
    return { start, end: suffixAt };
  }
  if (suffix.length === 0) {
    const at = closest(current, prefix, span.start);
    if (at < 0) return null;
    return { start: at + prefix.length, end: current.length };
  }
  const at = closest(current, suffix, span.start);
  if (at < 0) return null;
  return { start: 0, end: at };
}

function closest(haystack: string, needle: string, target: number): number {
  if (needle.length === 0 || needle.length > haystack.length) return -1;
  let from = 0;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    const distance = Math.abs(at - target);
    if (distance < bestDistance) {
      best = at;
      bestDistance = distance;
      if (distance === 0) break;
    }
    from = at + 1;
  }
  return best;
}
