import type { DatabaseSync } from "node:sqlite";
import { parser, type InlineContext, type MarkdownConfig } from "@lezer/markdown";
import { text } from "../db/rows.js";
import { isMediaId } from "../media/store.js";
import { indexNoteSearch } from "./search.js";

const NOTE_URL = "maru://note/";
const MEDIA_URL = "maru://media/";
const NOTE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** A note a `[[title]]` can resolve to. Resolution uses the title, then aliases. */
export interface LinkTarget {
  readonly id: string;
  readonly title: string;
  readonly aliases: readonly string[];
}

export interface ParsedLink {
  readonly kind: "link" | "embed";
  readonly toNote: string | null;
  readonly targetText: string;
}

export interface ParsedBody {
  readonly links: readonly ParsedLink[];
  readonly media: readonly string[];
}

interface WikiParts {
  readonly title: string;
  readonly heading: string | null;
  readonly label: string;
}

interface Replacement {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

/**
 * `[[Title]]` is not Markdown. The extension runs before the link parser so
 * `[[Title]]` stays one node, the same shape the editor can share.
 */
const wikiLinks: MarkdownConfig = {
  defineNodes: ["WikiLink", "WikiEmbed"],
  parseInline: [
    {
      name: "WikiLink",
      before: "Link",
      parse(cx, next, pos) {
        return parseWiki(cx, next, pos);
      },
    },
  ],
};

const noteParser = parser.configure([wikiLinks]);

export function aliasesOf(props: unknown): readonly string[] {
  const record = recordOf(props);
  if (record === null) return [];
  const value = record.aliases;
  if (typeof value === "string") return value.length > 0 ? [value] : [];
  if (!Array.isArray(value)) return [];
  const aliases: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) aliases.push(item);
  }
  return aliases;
}

/**
 * Exact title, then case-insensitive title, then the aliases property.
 * Two candidates at one step leave the link unresolved.
 */
export function resolveTitle(title: string, notes: readonly LinkTarget[]): string | null {
  if (title.length === 0) return null;
  const folded = title.toLowerCase();
  const steps = [
    notes.filter((note) => note.title === title),
    notes.filter((note) => note.title.toLowerCase() === folded),
    notes.filter((note) => note.aliases.includes(title)),
    notes.filter((note) => note.aliases.some((alias) => alias.toLowerCase() === folded)),
  ];
  for (const step of steps) {
    const pick = oneId(step);
    if (pick.status === "many") return null;
    if (pick.status === "one") return pick.id;
  }
  return null;
}

/** Links, embeds, unresolved wiki links, and media ids in one Markdown body. */
export function linksIn(body: string, notes: readonly LinkTarget[]): ParsedBody {
  const ids = new Set(notes.map((note) => note.id));
  const links: ParsedLink[] = [];
  const media: string[] = [];
  const seen = new Set<string>();
  noteParser.parse(body).iterate({
    enter(node) {
      if (node.name === "WikiLink" || node.name === "WikiEmbed") {
        const embed = node.name === "WikiEmbed";
        const parts = wikiParts(body.slice(node.from + (embed ? 3 : 2), node.to - 2));
        if (parts.title.length === 0) return false;
        links.push({
          kind: embed ? "embed" : "link",
          toNote: resolveTitle(parts.title, notes),
          targetText: parts.title,
        });
        return false;
      }
      if (node.name !== "Link" && node.name !== "Image" && node.name !== "Autolink") return;
      const url = urlOf(body, node.from, node.to, node.node.firstChild);
      if (url === null) return false;
      const parsed = parseMaru(url);
      if (parsed === null) return false;
      if (parsed.kind === "media") {
        if (!seen.has(parsed.id)) {
          seen.add(parsed.id);
          media.push(parsed.id);
        }
        return false;
      }
      links.push({
        kind: node.name === "Image" ? "embed" : "link",
        toNote: ids.has(parsed.id) ? parsed.id : null,
        targetText: parsed.id,
      });
      return false;
    },
  });
  return { links, media };
}

/**
 * Replaces each `[[…]]` that resolves to one note with `[label](maru://note/<id>)`.
 * An unresolved wiki link stays as written. `maru note write` calls this before
 * it applies the body. A later MCP write uses the same function.
 */
export function resolveWikiLinks(body: string, notes: readonly LinkTarget[]): string {
  const edits: Replacement[] = [];
  noteParser.parse(body).iterate({
    enter(node) {
      if (node.name !== "WikiLink" && node.name !== "WikiEmbed") return;
      const embed = node.name === "WikiEmbed";
      const parts = wikiParts(body.slice(node.from + (embed ? 3 : 2), node.to - 2));
      if (parts.title.length === 0 || unsafeLabel(parts.label)) return false;
      const id = resolveTitle(parts.title, notes);
      if (id === null) return false;
      edits.push({ from: node.from, to: node.to, text: markdownLink(parts.label, id, parts.heading, embed) });
      return false;
    },
  });
  let next = body;
  for (let index = edits.length - 1; index >= 0; index -= 1) {
    const edit = edits[index];
    if (edit === undefined) continue;
    next = `${next.slice(0, edit.from)}${edit.text}${next.slice(edit.to)}`;
  }
  return next;
}

/**
 * Writes this note's link and media rows from its stored body, then points
 * other notes' id links and wiki links at the current titles. Relation rows
 * are left for collections. Pass the indexed text from before this update, or
 * null when the note was just inserted.
 */
export function recordDerivedRows(
  db: DatabaseSync,
  id: string,
  previous: { readonly title: string; readonly body: string; readonly props: string } | null,
): void {
  indexNoteSearch(db, id, previous);
  syncNoteLinks(db, id);
  if (previous === null) {
    retargetNoteLinks(db, id);
    return;
  }
  const row = db.prepare("SELECT title, props FROM notes WHERE id = ?").get(id);
  if (row === undefined) return;
  if (text(row, "title") !== previous.title || text(row, "props") !== previous.props) retargetNoteLinks(db, id);
}

function syncNoteLinks(db: DatabaseSync, id: string): void {
  const row = db.prepare("SELECT body, props FROM notes WHERE id = ?").get(id);
  if (row === undefined) return;
  const props = JSON.parse(text(row, "props")) as unknown;
  const parsed = linksIn(text(row, "body"), targetsOf(db));
  const media = new Set(parsed.media);
  for (const mediaId of mediaInProps(props)) media.add(mediaId);
  db.prepare("DELETE FROM note_links WHERE from_note = ? AND kind IN ('link', 'embed')").run(id);
  db.prepare("DELETE FROM note_media WHERE note = ?").run(id);
  const insertLink = db.prepare(
    "INSERT INTO note_links (from_note, to_note, target_text, kind, property_id) VALUES (?, ?, ?, ?, NULL)",
  );
  for (const link of parsed.links) insertLink.run(id, link.toNote, link.targetText, link.kind);
  const insertMedia = db.prepare("INSERT INTO note_media (note, media_id) VALUES (?, ?)");
  for (const mediaId of media) insertMedia.run(id, mediaId);
}

function retargetNoteLinks(db: DatabaseSync, skipId: string): void {
  const rows = db
    .prepare(
      `SELECT id FROM notes
       WHERE id != ? AND (instr(body, '[[') > 0 OR instr(body, 'maru://note/') > 0)`,
    )
    .all(skipId);
  for (const row of rows) syncNoteLinks(db, text(row, "id"));
}

function targetsOf(db: DatabaseSync): LinkTarget[] {
  return db
    .prepare("SELECT id, title, props FROM notes")
    .all()
    .map((row) => ({
      id: text(row, "id"),
      title: text(row, "title"),
      aliases: aliasesOf(JSON.parse(text(row, "props")) as unknown),
    }));
}

function mediaInProps(props: unknown): readonly string[] {
  const record = recordOf(props);
  if (record === null || !Array.isArray(record.files)) return [];
  const ids: string[] = [];
  for (const item of record.files) {
    if (typeof item === "string" && isMediaId(item)) ids.push(item);
  }
  return ids;
}

function parseWiki(cx: InlineContext, next: number, pos: number): number {
  const embed = next === 33 && cx.char(pos + 1) === 91 && cx.char(pos + 2) === 91;
  const plain = next === 91 && cx.char(pos + 1) === 91;
  if ((!embed && !plain) || cx.hasOpenLink) return -1;
  const content = embed ? pos + 3 : pos + 2;
  let end = content;
  while (end < cx.end) {
    const code = cx.char(end);
    if (code === 10 || code === 13) return -1;
    if (code === 93) break;
    end += 1;
  }
  if (end === content || cx.char(end) !== 93 || cx.char(end + 1) !== 93) return -1;
  return cx.addElement(cx.elt(embed ? "WikiEmbed" : "WikiLink", pos, end + 2));
}

interface UrlChild {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly nextSibling: UrlChild | null;
}

function urlOf(body: string, from: number, to: number, child: UrlChild | null): string | null {
  let current = child;
  while (current !== null) {
    if (current.name === "URL") return body.slice(current.from, current.to);
    current = current.nextSibling;
  }
  const text = body.slice(from, to);
  return text.startsWith("maru://") ? text : null;
}

function parseMaru(url: string): { readonly kind: "note" | "media"; readonly id: string } | null {
  let value = url.trim();
  if (value.startsWith("<") && value.endsWith(">") && value.length >= 2) value = value.slice(1, -1);
  if (value.startsWith(NOTE_URL)) {
    const rest = value.slice(NOTE_URL.length);
    const hash = rest.indexOf("#");
    const id = hash === -1 ? rest : rest.slice(0, hash);
    if (!NOTE_ID.test(id)) return null;
    return { kind: "note", id };
  }
  if (value.startsWith(MEDIA_URL)) {
    const id = value.slice(MEDIA_URL.length);
    if (!isMediaId(id)) return null;
    return { kind: "media", id };
  }
  return null;
}

function wikiParts(raw: string): WikiParts {
  const inner = raw.trim();
  const pipe = inner.indexOf("|");
  const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
  const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
  const hash = target.indexOf("#");
  const title = (hash === -1 ? target : target.slice(0, hash)).trim();
  const heading = hash === -1 ? "" : target.slice(hash + 1).trim();
  return { title, heading: heading.length > 0 ? heading : null, label: alias.length > 0 ? alias : title };
}

function markdownLink(label: string, id: string, heading: string | null, embed: boolean): string {
  const fragment = heading === null ? "" : `#${encodeURIComponent(heading)}`;
  return `${embed ? "!" : ""}[${label}](${NOTE_URL}${id}${fragment})`;
}

function unsafeLabel(label: string): boolean {
  return label.includes("[") || label.includes("]") || label.includes("\n") || label.includes("\r");
}

type TitlePick =
  | { readonly status: "one"; readonly id: string }
  | { readonly status: "none" }
  | { readonly status: "many" };

function oneId(notes: readonly LinkTarget[]): TitlePick {
  const ids = new Set(notes.map((note) => note.id));
  if (ids.size > 1) return { status: "many" };
  if (ids.size === 0) return { status: "none" };
  const id = [...ids][0];
  return id === undefined ? { status: "none" } : { status: "one", id };
}

function recordOf(props: unknown): Record<string, unknown> | null {
  if (typeof props !== "object" || props === null || Array.isArray(props)) return null;
  return props as Record<string, unknown>;
}
