import type { DatabaseSync } from "node:sqlite";
import { int, text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

/** A search returns at most this many notes when the caller omits `limit`. */
const SEARCH_LIMIT = 20;

const MARK_BEFORE = "«";
const MARK_AFTER = "»";

export interface SearchNote {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly snippet: string;
  readonly updated: string;
}

export interface Backlink {
  readonly id: string;
  readonly title: string;
  readonly kind: "link" | "embed" | "relation";
  readonly snippet: string;
}

interface StoredNote {
  readonly rowId: number;
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly props: string;
  readonly parent: string | null;
  readonly updated: string;
  readonly trashed: boolean;
}

interface IndexedText {
  readonly title: string;
  readonly body: string;
  readonly props: string;
}

/**
 * Keeps `notes_fts` equal to this note. `previous` is the text last indexed,
 * or null when the note has never been indexed. The notes row must already
 * hold the new text.
 */
export function indexNoteSearch(db: DatabaseSync, id: string, previous: IndexedText | null): void {
  const row = db.prepare("SELECT rowid AS row_id, title, body, props FROM notes WHERE id = ?").get(id);
  if (row === undefined) return;
  const rowId = int(row, "row_id");
  if (previous !== null) {
    db.prepare("INSERT INTO notes_fts (notes_fts, rowid, title, body, props) VALUES ('delete', ?, ?, ?, ?)").run(
      rowId,
      previous.title,
      previous.body,
      previous.props,
    );
  }
  db.prepare("INSERT INTO notes_fts (rowid, title, body, props) VALUES (?, ?, ?, ?)").run(
    rowId,
    text(row, "title"),
    text(row, "body"),
    text(row, "props"),
  );
}

/**
 * Full-text search over notes (spec 0040 §2.7). Words of three or more
 * characters use the trigram index. A shorter word scans `title` and `body`
 * with a substring check, over the notes the longer words already matched,
 * or over every note when the query has no longer word. A title match ranks
 * above a body match. A newer note ranks above an older one on a tie.
 */
export function searchNotes(
  db: DatabaseSync,
  params: { readonly query: string; readonly limit?: number; readonly within?: string },
): { readonly notes: SearchNote[] } {
  const words = params.query.trim().split(/\s+/u).filter((word) => word.length > 0);
  if (words.length === 0) return { notes: [] };
  const notes = loadNotes(db);
  const byId = new Map(notes.map((note) => [note.id, note]));
  if (params.within !== undefined && !byId.has(params.within)) {
    throw new MethodError("not_found", `no note ${params.within}`);
  }
  const allowed = params.within === undefined ? null : subtree(notes, params.within);
  const long = words.filter((word) => characters(word) >= 3);
  const short = words.filter((word) => characters(word) < 3);
  let pool = notes.filter((note) => !note.trashed && (allowed === null || allowed.has(note.id)));
  if (long.length > 0) {
    const matched = ftsRowIds(db, long.map((word) => quoteFts(word)).join(" AND "));
    pool = pool.filter((note) => matched.has(note.rowId) && long.every((word) => containsFolded(note, word)));
  }
  if (short.length > 0) {
    pool = pool.filter((note) => short.every((word) => note.title.includes(word) || note.body.includes(word)));
  }
  const ranked = pool.map((note) => ({ note, titleRank: titleMatch(note.title, words) ? 0 : 1 }));
  ranked.sort((left, right) => compareHits(left, right));
  const limit = params.limit ?? SEARCH_LIMIT;
  return {
    notes: ranked.slice(0, limit).map((entry) => ({
      id: entry.note.id,
      title: entry.note.title,
      path: parentPath(byId, entry.note.id),
      snippet: snippetOf(entry.note, words),
      updated: entry.note.updated,
    })),
  };
}

/** Notes that link here, each with the line that holds the link. */
export function backlinksFor(db: DatabaseSync, id: string): { readonly links: Backlink[] } {
  const exists = db.prepare("SELECT id FROM notes WHERE id = ?").get(id);
  if (exists === undefined) throw new MethodError("not_found", `no note ${id}`);
  const rows = db
    .prepare(
      `SELECT note_links.from_note, note_links.kind, note_links.target_text, notes.title, notes.body
       FROM note_links
       JOIN notes ON notes.id = note_links.from_note
       WHERE note_links.to_note = ?
       ORDER BY note_links.id`,
    )
    .all(id);
  const seen = new Map<string, number>();
  const links: Backlink[] = [];
  for (const row of rows) {
    const from = text(row, "from_note");
    const target = text(row, "target_text");
    const needle = target === id ? `maru://note/${id}` : `[[${target}`;
    const key = `${from}\n${needle}`;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    links.push({
      id: from,
      title: text(row, "title"),
      kind: linkKind(text(row, "kind")),
      snippet: lineAround(text(row, "body"), needle, occurrence),
    });
  }
  return { links };
}

function loadNotes(db: DatabaseSync): StoredNote[] {
  return db
    .prepare(
      `SELECT rowid AS row_id, id, title, body, props, parent, updated, trashed_at
       FROM notes`,
    )
    .all()
    .map((row) => ({
      rowId: int(row, "row_id"),
      id: text(row, "id"),
      title: text(row, "title"),
      body: text(row, "body"),
      props: text(row, "props"),
      parent: textOrNull(row, "parent"),
      updated: text(row, "updated"),
      trashed: textOrNull(row, "trashed_at") !== null,
    }));
}

function ftsRowIds(db: DatabaseSync, match: string): Set<number> {
  const rows = db.prepare("SELECT rowid AS row_id FROM notes_fts WHERE notes_fts MATCH ?").all(match);
  const ids = new Set<number>();
  for (const row of rows) ids.add(int(row, "row_id"));
  return ids;
}

function subtree(notes: readonly StoredNote[], root: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const note of notes) {
    if (note.parent === null) continue;
    const list = children.get(note.parent);
    if (list === undefined) children.set(note.parent, [note.id]);
    else list.push(note.id);
  }
  const ids = new Set<string>();
  const stack = [root];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || ids.has(id)) continue;
    ids.add(id);
    const next = children.get(id);
    if (next !== undefined) {
      for (const child of next) stack.push(child);
    }
  }
  return ids;
}

function parentPath(byId: ReadonlyMap<string, StoredNote>, id: string): string {
  const titles: string[] = [];
  const seen = new Set<string>([id]);
  let parent = byId.get(id)?.parent ?? null;
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent);
    const note = byId.get(parent);
    if (note === undefined) break;
    titles.push(note.title);
    parent = note.parent;
  }
  titles.reverse();
  return titles.join("/");
}

function containsFolded(note: StoredNote, word: string): boolean {
  const needle = word.toLowerCase();
  return (
    note.title.toLowerCase().includes(needle) ||
    note.body.toLowerCase().includes(needle) ||
    note.props.toLowerCase().includes(needle)
  );
}

function titleMatch(title: string, words: readonly string[]): boolean {
  return words.every((word) => (characters(word) >= 3 ? title.toLowerCase().includes(word.toLowerCase()) : title.includes(word)));
}

function compareHits(
  left: { readonly note: StoredNote; readonly titleRank: number },
  right: { readonly note: StoredNote; readonly titleRank: number },
): number {
  if (left.titleRank !== right.titleRank) return left.titleRank - right.titleRank;
  if (left.note.updated !== right.note.updated) return left.note.updated < right.note.updated ? 1 : -1;
  if (left.note.id < right.note.id) return -1;
  if (left.note.id > right.note.id) return 1;
  return 0;
}

function snippetOf(note: StoredNote, words: readonly string[]): string {
  const fields = [note.title, note.body, note.props];
  for (const field of fields) {
    const found = earliest(field, words);
    if (found !== null) return mark(field, found.at, found.length);
  }
  return "";
}

function earliest(field: string, words: readonly string[]): { readonly at: number; readonly length: number } | null {
  let best: { readonly at: number; readonly length: number } | null = null;
  for (const word of words) {
    const at = characters(word) >= 3 ? field.toLowerCase().indexOf(word.toLowerCase()) : field.indexOf(word);
    if (at < 0) continue;
    if (best === null || at < best.at) best = { at, length: word.length };
  }
  return best;
}

function mark(field: string, at: number, length: number): string {
  const from = Math.max(0, at - 40);
  const to = Math.min(field.length, at + length + 40);
  const prefix = from > 0 ? "…" : "";
  const suffix = to < field.length ? "…" : "";
  const text = `${prefix}${field.slice(from, at)}${MARK_BEFORE}${field.slice(at, at + length)}${MARK_AFTER}${field.slice(at + length, to)}${suffix}`;
  return text.replaceAll("\n", " ").replaceAll("\r", " ");
}

function lineAround(body: string, needle: string, occurrence: number): string {
  let from = 0;
  let seen = 0;
  while (from <= body.length) {
    const at = body.indexOf(needle, from);
    if (at < 0) return "";
    seen += 1;
    if (seen === occurrence) {
      const start = body.lastIndexOf("\n", at - 1) + 1;
      const endBreak = body.indexOf("\n", at);
      const line = body.slice(start, endBreak < 0 ? body.length : endBreak).trim();
      return line.length > 240 ? line.slice(0, 240) : line;
    }
    from = at + Math.max(needle.length, 1);
  }
  return "";
}

function linkKind(value: string): "link" | "embed" | "relation" {
  if (value === "link" || value === "embed" || value === "relation") return value;
  throw new Error("note link kind is not link, embed, or relation");
}

function quoteFts(word: string): string {
  return `"${word.replaceAll('"', '""')}"`;
}

function characters(word: string): number {
  return Array.from(word).length;
}
