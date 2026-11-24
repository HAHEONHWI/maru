import type { DatabaseSync } from "node:sqlite";
import { text } from "../../db/rows.js";
import type { ImportKind } from "./types.js";

const ALIAS = "alias:";

/** The generated page that holds one source's tree. */
export function rootSourceId(label: string): string {
  return `maru:root:${label}`;
}

/** The generated "Import report" note. */
export function reportSourceId(label: string): string {
  return `maru:report:${label}`;
}

export function rootTitle(kind: ImportKind, label: string): string {
  return kind === "notion" ? `Notion: ${label}` : `Vault: ${label}`;
}

export function importAuthor(kind: ImportKind): string {
  return `import:${kind}`;
}

export const REPORT_TITLE = "Import report";

export function isReservedSource(sourceId: string): boolean {
  return sourceId.startsWith("maru:root:") || sourceId.startsWith("maru:report:");
}

/**
 * `import_sources` allows one row id per kind. The first source id of a note
 * uses the note id. A merged source id uses a distinct alias that still
 * resolves to that note (spec 0040 §7.2).
 */
export function aliasRowId(noteId: string, sourceId: string): string {
  return `${ALIAS}${noteId}/${sourceId}`;
}

export function noteIdFromRow(rowId: string): string {
  if (!rowId.startsWith(ALIAS)) return rowId;
  const rest = rowId.slice(ALIAS.length);
  const slash = rest.indexOf("/");
  return slash === -1 ? rest : rest.slice(0, slash);
}

export function lookupSource(db: DatabaseSync, kind: ImportKind, sourceId: string): string | null {
  const found = lookupBinding(db, kind, sourceId);
  return found === null ? null : found.noteId;
}

/** The note id for a source id, and whether that id is a merged alias. */
export function lookupBinding(
  db: DatabaseSync,
  kind: ImportKind,
  sourceId: string,
): { readonly noteId: string; readonly alias: boolean } | null {
  const row = db.prepare("SELECT row_id FROM import_sources WHERE kind = ? AND source_id = ?").get(kind, sourceId);
  if (row === undefined) return null;
  const rowId = text(row, "row_id");
  return { noteId: noteIdFromRow(rowId), alias: rowId.startsWith(ALIAS) };
}

export function primarySourceId(db: DatabaseSync, kind: ImportKind, noteId: string): string | null {
  const row = db.prepare("SELECT source_id FROM import_sources WHERE kind = ? AND row_id = ?").get(kind, noteId);
  if (row === undefined) return null;
  return text(row, "source_id");
}

export function sourceNoteMap(db: DatabaseSync, kind: ImportKind): Map<string, string> {
  const map = new Map<string, string>();
  const rows = db.prepare("SELECT source_id, row_id FROM import_sources WHERE kind = ?").all(kind);
  for (const row of rows) {
    map.set(text(row, "source_id"), noteIdFromRow(text(row, "row_id")));
  }
  return map;
}

export function bindSource(db: DatabaseSync, kind: ImportKind, sourceId: string, noteId: string, primary: boolean): void {
  const rowId = primary ? noteId : aliasRowId(noteId, sourceId);
  db.prepare("INSERT INTO import_sources (kind, source_id, row_id) VALUES (?, ?, ?)").run(kind, sourceId, rowId);
}
