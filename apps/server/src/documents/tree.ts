import type { DatabaseSync } from "node:sqlite";
import { appendEvent, withTransaction } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import { readDocumentRow, type DocumentRow } from "./record.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Move `id` under `parent` at `position`.
 * A cycle, including a move into the document's own subtree, is `conflict`.
 * A row whose parent is a collection cannot leave that collection.
 * A missing document or parent is `not_found`.
 */
export function moveDocument(
  db: DatabaseSync,
  id: string,
  parent: string | null,
  position: string,
  at: string,
  updatedBy: string,
): DocumentRow {
  return withTransaction(db, () => {
    const row = requireDocument(db, id);
    if (parent !== null && readDocumentRow(db, parent) === null) throw new MethodError("not_found", `no document ${parent}`);
    if (makesCycle(db, id, parent)) throw new MethodError("conflict", "a document cannot move into its own subtree");
    if (leavesCollection(db, row, parent)) throw new MethodError("conflict", "a row cannot leave its collection");
    if (row.parent === parent && row.position === position) return row;
    db.prepare("UPDATE documents SET parent = ?, position = ?, updated = ?, updated_by = ? WHERE id = ?").run(
      parent,
      position,
      at,
      updatedBy,
      id,
    );
    appendEvent(db, { type: "document", ref: id, createdAt: at });
    return requireDocument(db, id);
  });
}

/** Set `trashed_at` on `id` and every descendant that is not already trashed. */
export function trashSubtree(db: DatabaseSync, id: string, at: string, updatedBy: string): DocumentRow {
  return setTrash(db, id, at, updatedBy, true);
}

/** Clear `trashed_at` on `id` and every descendant that is trashed. */
export function restoreSubtree(db: DatabaseSync, id: string, at: string, updatedBy: string): DocumentRow {
  return setTrash(db, id, at, updatedBy, false);
}

/**
 * Delete documents trashed for at least `days`, children first.
 * A child that is still live is reparented onto the nearest ancestor that stays,
 * so the expired document can go. Updates, links, revisions, and media references go with it.
 * Returns the deleted ids. Each one has a `document` event, which replays as a delete.
 */
export function purgeTrashedDocuments(db: DatabaseSync, now: Date, days = 30): string[] {
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString();
  return withTransaction(db, () => {
    const documents = listPlacement(db);
    const trashedAt = new Map(documents.map((document) => [document.id, document.trashedAt]));
    const parentOf = new Map(documents.map((document) => [document.id, document.parent]));
    const doomed = new Set(
      documents.filter((document) => document.trashedAt !== null && document.trashedAt <= cutoff).map((document) => document.id),
    );
    if (doomed.size === 0) return [];
    reparentSurvivors(db, doomed, parentOf, now.toISOString());
    const ordered = leavesFirst(doomed, parentOf);
    for (const id of ordered) deleteDocument(db, id, now.toISOString());
    const gone = ordered.filter((id) => trashedAt.has(id));
    return gone;
  });
}

function setTrash(db: DatabaseSync, id: string, at: string, updatedBy: string, trash: boolean): DocumentRow {
  return withTransaction(db, () => {
    requireDocument(db, id);
    const changed = trash ? markTrashed(db, id, at, updatedBy) : markRestored(db, id, at, updatedBy);
    for (const documentId of changed) appendEvent(db, { type: "document", ref: documentId, createdAt: at });
    return requireDocument(db, id);
  });
}

function markTrashed(db: DatabaseSync, id: string, at: string, updatedBy: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id) AS (
        SELECT id FROM documents WHERE id = ?
        UNION ALL
        SELECT documents.id FROM documents JOIN tree ON documents.parent = tree.id
      )
      UPDATE documents
      SET trashed_at = ?, updated = ?, updated_by = ?
      WHERE id IN (SELECT id FROM tree) AND trashed_at IS NULL
      RETURNING id`,
    )
    .all(id, at, at, updatedBy);
  return rows.map((row) => text(row, "id"));
}

function markRestored(db: DatabaseSync, id: string, at: string, updatedBy: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id) AS (
        SELECT id FROM documents WHERE id = ?
        UNION ALL
        SELECT documents.id FROM documents JOIN tree ON documents.parent = tree.id
      )
      UPDATE documents
      SET trashed_at = NULL, updated = ?, updated_by = ?
      WHERE id IN (SELECT id FROM tree) AND trashed_at IS NOT NULL
      RETURNING id`,
    )
    .all(id, at, updatedBy);
  return rows.map((row) => text(row, "id"));
}

function makesCycle(db: DatabaseSync, id: string, parent: string | null): boolean {
  let cursor = parent;
  const seen = new Set<string>();
  while (cursor !== null) {
    if (cursor === id) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const row = db.prepare("SELECT parent FROM documents WHERE id = ?").get(cursor);
    if (row === undefined) return false;
    cursor = textOrNull(row, "parent");
  }
  return false;
}

function leavesCollection(db: DatabaseSync, row: DocumentRow, parent: string | null): boolean {
  if (row.parent === null || row.parent === parent) return false;
  const current = readDocumentRow(db, row.parent);
  return current !== null && current.kind === "collection";
}

function requireDocument(db: DatabaseSync, id: string): DocumentRow {
  const row = readDocumentRow(db, id);
  if (row === null) throw new MethodError("not_found", `no document ${id}`);
  return row;
}

interface PlacedDocument {
  readonly id: string;
  readonly parent: string | null;
  readonly trashedAt: string | null;
}

function listPlacement(db: DatabaseSync): PlacedDocument[] {
  const rows = db.prepare("SELECT id, parent, trashed_at FROM documents").all();
  return rows.map((row) => ({
    id: text(row, "id"),
    parent: textOrNull(row, "parent"),
    trashedAt: textOrNull(row, "trashed_at"),
  }));
}

function reparentSurvivors(
  db: DatabaseSync,
  doomed: ReadonlySet<string>,
  parentOf: ReadonlyMap<string, string | null>,
  at: string,
): void {
  const update = db.prepare("UPDATE documents SET parent = ? WHERE id = ?");
  for (const [id, parent] of parentOf) {
    if (parent === null || !doomed.has(parent) || doomed.has(id)) continue;
    const next = survivingAncestor(parent, doomed, parentOf);
    update.run(next, id);
    appendEvent(db, { type: "document", ref: id, createdAt: at });
  }
}

function survivingAncestor(parent: string, doomed: ReadonlySet<string>, parentOf: ReadonlyMap<string, string | null>): string | null {
  let cursor: string | null = parent;
  const seen = new Set<string>();
  while (cursor !== null && doomed.has(cursor)) {
    if (seen.has(cursor)) return null;
    seen.add(cursor);
    cursor = parentOf.get(cursor) ?? null;
  }
  return cursor;
}

function leavesFirst(doomed: ReadonlySet<string>, parentOf: ReadonlyMap<string, string | null>): string[] {
  const children = new Map<string, string[]>();
  for (const id of doomed) {
    const parent = parentOf.get(id) ?? null;
    if (parent === null || !doomed.has(parent)) continue;
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  const remaining = new Set(doomed);
  const ordered: string[] = [];
  while (remaining.size > 0) {
    let progressed = false;
    for (const id of [...remaining]) {
      const kids = children.get(id) ?? [];
      if (kids.some((kid) => remaining.has(kid))) continue;
      ordered.push(id);
      remaining.delete(id);
      progressed = true;
    }
    if (!progressed) break;
  }
  return ordered;
}

function deleteDocument(db: DatabaseSync, id: string, at: string): void {
  dropSearch(db, id);
  db.prepare("DELETE FROM document_updates WHERE document = ?").run(id);
  db.prepare("DELETE FROM document_links WHERE from_document = ? OR to_document = ?").run(id, id);
  db.prepare("DELETE FROM document_revisions WHERE document = ?").run(id);
  db.prepare("DELETE FROM document_media WHERE document = ?").run(id);
  db.prepare("DELETE FROM documents WHERE id = ?").run(id);
  appendEvent(db, { type: "document", ref: id, createdAt: at });
}

/**
 * External-content FTS5 answers a rowid query from the documents table even when
 * that row was never indexed. Deleting it then reports the database as malformed,
 * so membership is read from the index itself.
 */
function dropSearch(db: DatabaseSync, id: string): void {
  const located = db.prepare("SELECT rowid FROM documents WHERE id = ?").get(id);
  const rowid = located?.rowid;
  if (typeof rowid !== "number") return;
  const indexed = db.prepare("SELECT id FROM documents_fts_docsize WHERE id = ?").get(rowid);
  if (indexed === undefined) return;
  const row = readDocumentRow(db, id);
  if (row === null) return;
  db.prepare("INSERT INTO documents_fts (documents_fts, rowid, title, body, props) VALUES ('delete', ?, ?, ?, ?)").run(
    rowid,
    row.title,
    row.body,
    row.props,
  );
}
