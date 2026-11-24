import type { DatabaseSync } from "node:sqlite";
import { appendEvent, withTransaction } from "../db/database.js";
import { text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import { readNoteRow, type NoteRow } from "./record.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Move `id` under `parent` at `position`.
 * A cycle, including a move into the note's own subtree, is `conflict`.
 * A row whose parent is a collection cannot leave that collection.
 * A missing note or parent is `not_found`.
 */
export function moveNote(
  db: DatabaseSync,
  id: string,
  parent: string | null,
  position: string,
  at: string,
  updatedBy: string,
): NoteRow {
  return withTransaction(db, () => {
    const row = requireNote(db, id);
    if (parent !== null && readNoteRow(db, parent) === null) throw new MethodError("not_found", `no note ${parent}`);
    if (makesCycle(db, id, parent)) throw new MethodError("conflict", "a note cannot move into its own subtree");
    if (leavesCollection(db, row, parent)) throw new MethodError("conflict", "a row cannot leave its collection");
    if (row.parent === parent && row.position === position) return row;
    db.prepare("UPDATE notes SET parent = ?, position = ?, updated = ?, updated_by = ? WHERE id = ?").run(
      parent,
      position,
      at,
      updatedBy,
      id,
    );
    appendEvent(db, { type: "note", ref: id, createdAt: at });
    return requireNote(db, id);
  });
}

/** Set `trashed_at` on `id` and every descendant that is not already trashed. */
export function trashSubtree(db: DatabaseSync, id: string, at: string, updatedBy: string): NoteRow {
  return setTrash(db, id, at, updatedBy, true);
}

/** Clear `trashed_at` on `id` and every descendant that is trashed. */
export function restoreSubtree(db: DatabaseSync, id: string, at: string, updatedBy: string): NoteRow {
  return setTrash(db, id, at, updatedBy, false);
}

/**
 * Delete notes trashed for at least `days`, children first.
 * A child that is still live is reparented onto the nearest ancestor that stays,
 * so the expired note can go. Updates, links, revisions, and media references go with it.
 * Returns the deleted ids. Each one has a `note` event, which replays as a delete.
 */
export function purgeTrashedNotes(db: DatabaseSync, now: Date, days = 30): string[] {
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString();
  return withTransaction(db, () => {
    const notes = listPlacement(db);
    const trashedAt = new Map(notes.map((note) => [note.id, note.trashedAt]));
    const parentOf = new Map(notes.map((note) => [note.id, note.parent]));
    const doomed = new Set(
      notes.filter((note) => note.trashedAt !== null && note.trashedAt <= cutoff).map((note) => note.id),
    );
    if (doomed.size === 0) return [];
    reparentSurvivors(db, doomed, parentOf, now.toISOString());
    const ordered = leavesFirst(doomed, parentOf);
    for (const id of ordered) deleteNote(db, id, now.toISOString());
    const gone = ordered.filter((id) => trashedAt.has(id));
    return gone;
  });
}

function setTrash(db: DatabaseSync, id: string, at: string, updatedBy: string, trash: boolean): NoteRow {
  return withTransaction(db, () => {
    requireNote(db, id);
    const changed = trash ? markTrashed(db, id, at, updatedBy) : markRestored(db, id, at, updatedBy);
    for (const noteId of changed) appendEvent(db, { type: "note", ref: noteId, createdAt: at });
    return requireNote(db, id);
  });
}

function markTrashed(db: DatabaseSync, id: string, at: string, updatedBy: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE tree(id) AS (
        SELECT id FROM notes WHERE id = ?
        UNION ALL
        SELECT notes.id FROM notes JOIN tree ON notes.parent = tree.id
      )
      UPDATE notes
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
        SELECT id FROM notes WHERE id = ?
        UNION ALL
        SELECT notes.id FROM notes JOIN tree ON notes.parent = tree.id
      )
      UPDATE notes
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
    const row = db.prepare("SELECT parent FROM notes WHERE id = ?").get(cursor);
    if (row === undefined) return false;
    cursor = textOrNull(row, "parent");
  }
  return false;
}

function leavesCollection(db: DatabaseSync, row: NoteRow, parent: string | null): boolean {
  if (row.parent === null || row.parent === parent) return false;
  const current = readNoteRow(db, row.parent);
  return current !== null && current.kind === "collection";
}

function requireNote(db: DatabaseSync, id: string): NoteRow {
  const row = readNoteRow(db, id);
  if (row === null) throw new MethodError("not_found", `no note ${id}`);
  return row;
}

interface PlacedNote {
  readonly id: string;
  readonly parent: string | null;
  readonly trashedAt: string | null;
}

function listPlacement(db: DatabaseSync): PlacedNote[] {
  const rows = db.prepare("SELECT id, parent, trashed_at FROM notes").all();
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
  const update = db.prepare("UPDATE notes SET parent = ? WHERE id = ?");
  for (const [id, parent] of parentOf) {
    if (parent === null || !doomed.has(parent) || doomed.has(id)) continue;
    const next = survivingAncestor(parent, doomed, parentOf);
    update.run(next, id);
    appendEvent(db, { type: "note", ref: id, createdAt: at });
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

function deleteNote(db: DatabaseSync, id: string, at: string): void {
  dropSearch(db, id);
  db.prepare("DELETE FROM note_updates WHERE note = ?").run(id);
  db.prepare("DELETE FROM note_links WHERE from_note = ? OR to_note = ?").run(id, id);
  db.prepare("DELETE FROM note_revisions WHERE note = ?").run(id);
  db.prepare("DELETE FROM note_media WHERE note = ?").run(id);
  db.prepare("DELETE FROM notes WHERE id = ?").run(id);
  appendEvent(db, { type: "note", ref: id, createdAt: at });
}

/**
 * External-content FTS5 answers a rowid query from the notes table even when
 * that row was never indexed. Deleting it then reports the database as malformed,
 * so membership is read from the index itself.
 */
function dropSearch(db: DatabaseSync, id: string): void {
  const located = db.prepare("SELECT rowid FROM notes WHERE id = ?").get(id);
  const rowid = located?.rowid;
  if (typeof rowid !== "number") return;
  const indexed = db.prepare("SELECT id FROM notes_fts_docsize WHERE id = ?").get(rowid);
  if (indexed === undefined) return;
  const row = readNoteRow(db, id);
  if (row === null) return;
  db.prepare("INSERT INTO notes_fts (notes_fts, rowid, title, body, props) VALUES ('delete', ?, ?, ?, ?)").run(
    rowid,
    row.title,
    row.body,
    row.props,
  );
}
