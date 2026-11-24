import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Params, Result } from "@chaeyn/maru-protocol";
import { withTransaction } from "../../db/database.js";
import { text } from "../../db/rows.js";
import { MethodError } from "../../protocol/errors.js";
import type { Hub } from "../../protocol/hub.js";
import { forgetNotes } from "../store.js";
import { deriveTitle } from "../derive-title.js";
import { listNoteRows, readNoteRow, type NoteRow } from "../record.js";
import { contentKey } from "./duplicates.js";
import { canonicalBody, resolveSourceLinks, unresolvedSourceLinks } from "./links.js";
import { textMatches } from "./plaintext.js";
import { buildReport, countImported, reportFolderName, writeReportFiles } from "./report.js";
import {
  bindSource,
  importAuthor,
  isReservedSource,
  lookupBinding,
  lookupSource,
  primarySourceId,
  REPORT_TITLE,
  reportSourceId,
  rootSourceId,
  rootTitle,
  sourceNoteMap,
} from "./sources.js";
import { emptyTallies, parseTallies, type PossibleNote, type Tallies } from "./tallies.js";
import type { ConvertedNote, ImportCounts, ImportKind, ImportRole, NoteImportReader } from "./types.js";
import { listOf, noteShape, propsJson, recordOf, writeImportedNote, type NoteDraft } from "./write.js";

/** The protocol allows at most 50 notes in one `note.import` batch. */
export const NOTE_IMPORT_BATCH = 50;

export type ImportCall = (params: Params<"note.import">) => Promise<Result<"note.import">>;

export interface RunNoteImportOptions {
  readonly batchSize?: number;
  /** Called after a batch has committed. Index 0 is the first batch. */
  readonly afterBatch?: (index: number) => void;
}

interface OpenRun {
  readonly id: string;
  readonly started: string;
  readonly phase: string;
  readonly tallies: Tallies;
}

interface NoteIn {
  readonly sourceId: string;
  readonly kind: "page" | "collection";
  readonly parentSourceId: string | null;
  readonly position: string;
  readonly title: string;
  readonly body: string;
  readonly created: string;
  readonly updated: string;
  readonly sourcePlain: string;
  readonly props: Record<string, unknown>;
  readonly schema: Record<string, unknown> | null;
  readonly views: readonly unknown[] | null;
  readonly attachments: readonly { readonly name: string }[];
}

const remembered = new WeakMap<DatabaseSync, Map<string, Result<"note.import">>>();

/**
 * `note.import`: open a run, write one batch, or finish it (spec 0040 §7.2).
 * A repeated `key` returns the first result. An unfinished run for the same
 * kind and label is resumed instead of started again.
 */
export function noteImport(
  db: DatabaseSync,
  dataDir: string,
  now: () => Date,
  hub: Hub,
  params: Params<"note.import">,
): Result<"note.import"> {
  const hit = remembered.get(db)?.get(params.key);
  if (hit !== undefined) return hit;
  const result =
    params.phase === "open"
      ? openRun(db, now, hub, params)
      : params.phase === "batch"
        ? batchRun(db, now, hub, params)
        : finishRun(db, dataDir, now, hub, params);
  let cache = remembered.get(db);
  if (cache === undefined) {
    cache = new Map();
    remembered.set(db, cache);
  }
  cache.set(params.key, result);
  return result;
}

/** Send a reader's notes through `note.import` in topological batches. */
export async function runNoteImport(
  reader: NoteImportReader,
  call: ImportCall,
  options: RunNoteImportOptions = {},
): Promise<Result<"note.import">> {
  const batchSize = options.batchSize ?? NOTE_IMPORT_BATCH;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > NOTE_IMPORT_BATCH) {
    throw new MethodError("invalid_params", "an import batch has 1 to 50 notes");
  }
  const notes = orderNotes(reader.notes());
  await call({ key: randomUUID(), kind: reader.kind, label: reader.label, phase: "open" });
  const chunks = chunk(notes, batchSize);
  for (let index = 0; index < chunks.length; index += 1) {
    const group = chunks[index];
    if (group === undefined) continue;
    await call({
      key: randomUUID(),
      kind: reader.kind,
      label: reader.label,
      phase: "batch",
      notes: group.map(protocolNote),
    });
    options.afterBatch?.(index);
  }
  return call({
    key: randomUUID(),
    kind: reader.kind,
    label: reader.label,
    phase: "finish",
    source: reader.sourceCounts(),
    skipped: reader.skipped(),
    missing: reader.missing(),
    attachmentFailures: reader.attachmentFailures(),
    externalFiles: reader.externalFiles(),
    brokenTargets: [...reader.brokenTargets()],
    ownerConfirmed: reader.ownerConfirmed,
  });
}

/** Parents before children. A cycle is rejected. */
export function orderNotes<T extends { readonly sourceId: string; readonly parentSourceId: string | null }>(
  notes: readonly T[],
): T[] {
  const byId = new Map(notes.map((note) => [note.sourceId, note]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: T[] = [];
  const visit = (note: T): void => {
    if (visited.has(note.sourceId)) return;
    if (visiting.has(note.sourceId)) throw new MethodError("invalid_params", "import notes contain a parent cycle");
    visiting.add(note.sourceId);
    if (note.parentSourceId !== null) {
      const parent = byId.get(note.parentSourceId);
      if (parent !== undefined) visit(parent);
    }
    visiting.delete(note.sourceId);
    visited.add(note.sourceId);
    ordered.push(note);
  };
  for (const note of notes) visit(note);
  return ordered;
}

function openRun(
  db: DatabaseSync,
  now: () => Date,
  hub: Hub,
  params: Params<"note.import">,
): Result<"note.import"> {
  const existing = loadOpen(db, params.kind, params.label);
  if (existing !== null) {
    return view(existing, true, lookupSource(db, params.kind, rootSourceId(params.label)));
  }
  const id = randomUUID();
  const at = now().toISOString();
  const tallies = emptyTallies();
  const touched: string[] = [];
  let rootId: string | null = null;
  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO import_runs (id, source_kind, label, started, finished, phase, counts, report_path)
       VALUES (?, ?, ?, ?, NULL, 'batches', ?, NULL)`,
    ).run(id, params.kind, params.label, at, JSON.stringify(tallies));
    const root = ensureRoot(db, params.kind, params.label, at);
    rootId = root.id;
    if (root.fresh) touched.push(root.id);
  });
  forgetNotes(db, touched);
  hub.flush();
  return view({ id, started: at, phase: "batches", tallies }, false, rootId);
}

function batchRun(
  db: DatabaseSync,
  now: () => Date,
  hub: Hub,
  params: Params<"note.import">,
): Result<"note.import"> {
  const open = requireOpen(db, params.kind, params.label);
  const at = now().toISOString();
  const touched: string[] = [];
  withTransaction(db, () => {
    for (const note of (params.notes ?? []).map(incoming)) {
      const id = applyItem(db, params.kind, params.label, open.tallies, note, at);
      if (id !== null) touched.push(id);
    }
    saveTallies(db, open.id, open.tallies);
  });
  forgetNotes(db, touched);
  hub.flush();
  return view(open, false, lookupSource(db, params.kind, rootSourceId(params.label)));
}

function finishRun(
  db: DatabaseSync,
  dataDir: string,
  now: () => Date,
  hub: Hub,
  params: Params<"note.import">,
): Result<"note.import"> {
  const open = requireOpen(db, params.kind, params.label);
  const at = now().toISOString();
  const broken = new Set(params.brokenTargets ?? []);
  const touched: string[] = [];
  withTransaction(db, () => {
    db.prepare("UPDATE import_runs SET phase = 'links' WHERE id = ?").run(open.id);
    touched.push(...resolveRunLinks(db, params.kind, open.tallies, broken, at));
    saveTallies(db, open.id, open.tallies);
  });
  forgetNotes(db, touched);
  hub.flush();
  const rootId = lookupSource(db, params.kind, rootSourceId(params.label));
  if (rootId === null) throw new MethodError("invalid_params", "import root is missing");
  const source = params.source ?? emptyCounts();
  const imported = countImported(db, params.kind, params.label, rootId, open.tallies);
  const previous = hasFinishedRun(db, params.kind, params.label, open.id);
  const rerunFailed = previous && (open.tallies.created !== 0 || open.tallies.updated !== 0);
  const built = buildReport({
    kind: params.kind,
    label: params.label,
    runId: open.id,
    started: open.started,
    finished: at,
    source,
    imported,
    skipped: params.skipped ?? [],
    missing: params.missing ?? [],
    attachmentFailures: params.attachmentFailures ?? [],
    externalFiles: params.externalFiles ?? [],
    brokenLinks: open.tallies.brokenLinks,
    missingLinks: open.tallies.missingLinks,
    textCheck: open.tallies.textCheck,
    merged: open.tallies.merged,
    possible: open.tallies.possible,
    created: open.tallies.created,
    updated: open.tallies.updated,
    attachmentsBySource: open.tallies.attachments,
    rerunFailed,
    ownerConfirmed: params.ownerConfirmed === true,
    titleOf: (noteId) => readNoteRow(db, noteId)?.title ?? noteId,
  });
  const folder = reportFolderName(params.kind, params.label, open.started);
  const relative = `import/${folder}`;
  writeReportFiles(join(dataDir, "import", folder), built.markdown, built.document);
  let reportNoteId = "";
  withTransaction(db, () => {
    db.prepare("UPDATE import_runs SET phase = 'report' WHERE id = ?").run(open.id);
    reportNoteId = ensureReport(db, params.kind, params.label, rootId, built.markdown, at);
    db.prepare(
      "UPDATE import_runs SET finished = ?, phase = 'done', report_path = ?, counts = ? WHERE id = ?",
    ).run(at, relative, JSON.stringify(open.tallies), open.id);
  });
  forgetNotes(db, [reportNoteId]);
  hub.flush();
  return {
    runId: open.id,
    phase: "done",
    created: open.tallies.created,
    updated: open.tallies.updated,
    merged: open.tallies.merged.length,
    resumed: false,
    rootId,
    reportNoteId,
    pass: built.pass,
    report: built.markdown,
  };
}

function applyItem(
  db: DatabaseSync,
  kind: ImportKind,
  label: string,
  tallies: Tallies,
  item: NoteIn,
  at: string,
): string | null {
  if (item.sourceId.startsWith("maru:") || isReservedSource(item.sourceId)) {
    throw new MethodError("invalid_params", "a source id must not start with maru:");
  }
  if (!tallies.sourceIds.includes(item.sourceId)) tallies.sourceIds.push(item.sourceId);
  tallies.attachments[item.sourceId] = item.attachments.length;
  const parent = parentOf(db, kind, label, item.parentSourceId);
  const role: ImportRole = item.kind === "collection" ? "collection" : parent.collection ? "row" : "page";
  const author = importAuthor(kind);
  const binding = lookupBinding(db, kind, item.sourceId);
  if (binding !== null) {
    if (binding.alias) {
      const kept = primarySourceId(db, kind, binding.noteId) ?? binding.noteId;
      rememberMerge(tallies, item, binding.noteId, kept, role);
      const row = readNoteRow(db, binding.noteId);
      setText(tallies, item, row === null ? item.body : row.body);
      return null;
    }
    const row = readNoteRow(db, binding.noteId);
    if (row === null) throw new MethodError("conflict", "import source points at a missing note");
    const draft = draftOf(item, binding.noteId, parent.id, author);
    const map = sourceNoteMap(db, kind);
    let wrote: string | null = null;
    if (!sameImported(db, draft, row, map)) {
      const effect = writeImportedNote(db, draft, { revise: true, at });
      if (effect === "updated") tallies.updated += 1;
      if (effect !== "unchanged") wrote = binding.noteId;
    }
    const stored = readNoteRow(db, binding.noteId);
    setText(tallies, item, stored === null ? item.body : stored.body);
    recordPossible(db, kind, tallies, item, binding.noteId, map);
    return wrote;
  }
  const map = sourceNoteMap(db, kind);
  const match = findMatch(db, kind, item, map);
  if (match !== null) {
    bindSource(db, kind, item.sourceId, match.id, false);
    rememberMerge(tallies, item, match.id, match.sourceId, role);
    setText(tallies, item, match.body);
    return null;
  }
  const id = randomUUID();
  const draft = draftOf(item, id, parent.id, author);
  const effect = writeImportedNote(db, draft, { revise: false, at });
  bindSource(db, kind, item.sourceId, id, true);
  if (effect === "created") tallies.created += 1;
  recordPossible(db, kind, tallies, item, id, sourceNoteMap(db, kind));
  const stored = readNoteRow(db, id);
  setText(tallies, item, stored === null ? item.body : stored.body);
  return effect === "unchanged" ? null : id;
}

function sameImported(db: DatabaseSync, draft: NoteDraft, row: NoteRow, map: ReadonlyMap<string, string>): boolean {
  const shaped = noteShape(db, draft);
  return (
    shaped.title === row.title &&
    canonicalBody(draft.body, map) === canonicalBody(row.body, map) &&
    shaped.props === row.props &&
    shaped.schema === row.schema &&
    shaped.views === row.views &&
    draft.kind === row.kind &&
    draft.parent === row.parent &&
    draft.position === row.position &&
    draft.created === row.created &&
    draft.updated === row.updated
  );
}

function resolveRunLinks(
  db: DatabaseSync,
  kind: ImportKind,
  tallies: Tallies,
  broken: ReadonlySet<string>,
  at: string,
): string[] {
  const map = sourceNoteMap(db, kind);
  const author = importAuthor(kind);
  const seen = new Set<string>();
  const touched: string[] = [];
  tallies.brokenLinks = [];
  tallies.missingLinks = [];
  for (const sourceId of tallies.sourceIds) {
    const noteId = map.get(sourceId);
    if (noteId === undefined || seen.has(noteId)) continue;
    seen.add(noteId);
    const row = readNoteRow(db, noteId);
    if (row === null || isReservedNote(db, kind, noteId)) continue;
    const resolved = resolveSourceLinks(row.body, map);
    const body = resolved === row.body ? row.body : resolved;
    if (resolved !== row.body) {
      writeImportedNote(db, draftFromStored(row, resolved, author), { revise: false, at });
      touched.push(noteId);
    }
    for (const link of unresolvedSourceLinks(body)) {
      const failure = { fromSourceId: sourceId, noteId, target: link.target, label: link.label };
      if (broken.has(link.target)) tallies.brokenLinks.push(failure);
      else tallies.missingLinks.push(failure);
    }
  }
  return touched;
}

function ensureRoot(
  db: DatabaseSync,
  kind: ImportKind,
  label: string,
  at: string,
): { readonly id: string; readonly fresh: boolean } {
  const sourceId = rootSourceId(label);
  const existing = lookupSource(db, kind, sourceId);
  if (existing !== null) return { id: existing, fresh: false };
  const id = randomUUID();
  writeImportedNote(
    db,
    {
      id,
      kind: "page",
      parent: null,
      position: nextPosition(db, null),
      title: rootTitle(kind, label),
      body: "",
      props: {},
      schema: null,
      views: null,
      created: at,
      updated: at,
      author: importAuthor(kind),
    },
    { revise: false, at },
  );
  bindSource(db, kind, sourceId, id, true);
  return { id, fresh: true };
}

function ensureReport(
  db: DatabaseSync,
  kind: ImportKind,
  label: string,
  rootId: string,
  body: string,
  at: string,
): string {
  const sourceId = reportSourceId(label);
  const author = importAuthor(kind);
  const existing = lookupSource(db, kind, sourceId);
  if (existing === null) {
    const id = randomUUID();
    writeImportedNote(
      db,
      {
        id,
        kind: "page",
        parent: rootId,
        position: nextPosition(db, rootId),
        title: REPORT_TITLE,
        body,
        props: {},
        schema: null,
        views: null,
        created: at,
        updated: at,
        author,
      },
      { revise: false, at },
    );
    bindSource(db, kind, sourceId, id, true);
    return id;
  }
  const row = readNoteRow(db, existing);
  if (row === null) throw new MethodError("conflict", "import report is missing");
  writeImportedNote(
    db,
    {
      id: existing,
      kind: "page",
      parent: rootId,
      position: row.position,
      title: REPORT_TITLE,
      body,
      props: {},
      schema: null,
      views: null,
      created: row.created,
      updated: at,
      author,
    },
    { revise: true, at },
  );
  return existing;
}

function parentOf(
  db: DatabaseSync,
  kind: ImportKind,
  label: string,
  parentSourceId: string | null,
): { readonly id: string; readonly collection: boolean } {
  if (parentSourceId === null) {
    const root = lookupSource(db, kind, rootSourceId(label));
    if (root === null) throw new MethodError("invalid_params", "import root is missing");
    return { id: root, collection: false };
  }
  const id = lookupSource(db, kind, parentSourceId);
  if (id === null) throw new MethodError("invalid_params", `import parent was not imported: ${parentSourceId}`);
  const row = readNoteRow(db, id);
  if (row === null) throw new MethodError("invalid_params", `import parent was not imported: ${parentSourceId}`);
  return { id, collection: row.kind === "collection" };
}

function findMatch(
  db: DatabaseSync,
  kind: ImportKind,
  item: NoteIn,
  map: ReadonlyMap<string, string>,
): { readonly id: string; readonly sourceId: string; readonly body: string } | null {
  const key = contentKey(deriveTitle(item.title), canonicalBody(item.body, map), propsJson(item.props));
  for (const row of listNoteRows(db)) {
    if (row.trashedAt !== null || isReservedNote(db, kind, row.id)) continue;
    if (contentKey(row.title, canonicalBody(row.body, map), row.props) !== key) continue;
    return { id: row.id, sourceId: primarySourceId(db, kind, row.id) ?? row.id, body: row.body };
  }
  return null;
}

function recordPossible(
  db: DatabaseSync,
  kind: ImportKind,
  tallies: Tallies,
  item: NoteIn,
  noteId: string,
  map: ReadonlyMap<string, string>,
): void {
  const title = deriveTitle(item.title);
  const key = contentKey(title, canonicalBody(item.body, map), propsJson(item.props));
  const peers: PossibleNote[] = [];
  for (const row of listNoteRows(db)) {
    if (row.id === noteId || row.trashedAt !== null || row.title !== title) continue;
    if (isReservedNote(db, kind, row.id)) continue;
    if (contentKey(row.title, canonicalBody(row.body, map), row.props) === key) continue;
    const sourceId = primarySourceId(db, kind, row.id);
    if (sourceId === null || isReservedSource(sourceId)) continue;
    peers.push({ sourceId, noteId: row.id });
  }
  if (peers.length === 0) return;
  let group = tallies.possible.find((itemGroup) => itemGroup.title === title);
  if (group === undefined) {
    group = { title, notes: [] };
    tallies.possible.push(group);
  }
  const notes = [{ sourceId: item.sourceId, noteId }, ...peers];
  for (const note of notes) {
    if (!group.notes.some((existing) => existing.noteId === note.noteId)) group.notes.push(note);
  }
}

function rememberMerge(tallies: Tallies, item: NoteIn, noteId: string, keptSourceId: string, role: ImportRole): void {
  if (tallies.merged.some((itemMerge) => itemMerge.sourceId === item.sourceId)) return;
  tallies.merged.push({ title: deriveTitle(item.title), keptSourceId, sourceId: item.sourceId, noteId, role });
}

function setText(tallies: Tallies, item: NoteIn, markdown: string): void {
  tallies.textCheck = tallies.textCheck.filter((failure) => failure.sourceId !== item.sourceId);
  if (!textMatches(item.sourcePlain, markdown)) {
    tallies.textCheck.push({ sourceId: item.sourceId, title: deriveTitle(item.title) });
  }
}

function draftOf(item: NoteIn, id: string, parent: string, author: string): NoteDraft {
  return {
    id,
    kind: item.kind,
    parent,
    position: item.position,
    title: item.title,
    body: item.body,
    props: item.props,
    schema: item.schema,
    views: item.views,
    created: item.created,
    updated: item.updated,
    author,
  };
}

function draftFromStored(row: NoteRow, body: string, author: string): NoteDraft {
  return {
    id: row.id,
    kind: row.kind,
    parent: row.parent,
    position: row.position,
    title: row.title,
    body,
    props: recordOf(parseJson(row.props)),
    schema: row.kind === "collection" ? recordOf(parseJson(row.schema)) : null,
    views: row.kind === "collection" ? listOf(parseJson(row.views)) : null,
    created: row.created,
    updated: row.updated,
    author,
  };
}

function isReservedNote(db: DatabaseSync, kind: ImportKind, noteId: string): boolean {
  const sourceId = primarySourceId(db, kind, noteId);
  return sourceId !== null && isReservedSource(sourceId);
}

function loadOpen(db: DatabaseSync, kind: ImportKind, label: string): OpenRun | null {
  const row = db
    .prepare(
      `SELECT id, started, phase, counts FROM import_runs
       WHERE source_kind = ? AND label = ? AND finished IS NULL
       ORDER BY started DESC, id DESC LIMIT 1`,
    )
    .get(kind, label);
  if (row === undefined) return null;
  return {
    id: text(row, "id"),
    started: text(row, "started"),
    phase: text(row, "phase"),
    tallies: parseTallies(text(row, "counts")),
  };
}

function requireOpen(db: DatabaseSync, kind: ImportKind, label: string): OpenRun {
  const open = loadOpen(db, kind, label);
  if (open === null) throw new MethodError("invalid_params", "no open import run");
  return open;
}

function hasFinishedRun(db: DatabaseSync, kind: ImportKind, label: string, exceptId: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM import_runs
       WHERE source_kind = ? AND label = ? AND finished IS NOT NULL AND id != ?
       LIMIT 1`,
    )
    .get(kind, label, exceptId);
  return row !== undefined;
}

function saveTallies(db: DatabaseSync, id: string, tallies: Tallies): void {
  db.prepare("UPDATE import_runs SET counts = ? WHERE id = ?").run(JSON.stringify(tallies), id);
}

function view(open: OpenRun, resumed: boolean, rootId: string | null): Result<"note.import"> {
  return {
    runId: open.id,
    phase: open.phase,
    created: open.tallies.created,
    updated: open.tallies.updated,
    merged: open.tallies.merged.length,
    resumed,
    rootId,
    reportNoteId: null,
    pass: null,
    report: null,
  };
}

function nextPosition(db: DatabaseSync, parent: string | null): string {
  const rows =
    parent === null
      ? db.prepare("SELECT position FROM notes WHERE parent IS NULL ORDER BY position").all()
      : db.prepare("SELECT position FROM notes WHERE parent = ? ORDER BY position").all(parent);
  const last = rows.at(-1);
  if (last === undefined) return "a0";
  return `${text(last, "position")}0`;
}

function incoming(note: NonNullable<Params<"note.import">["notes"]>[number]): NoteIn {
  return {
    sourceId: note.sourceId,
    kind: note.kind,
    parentSourceId: note.parentSourceId,
    position: note.position,
    title: note.title,
    body: note.body,
    created: note.created,
    updated: note.updated,
    sourcePlain: note.sourcePlain,
    props: recordOf(note.props),
    schema: note.kind === "collection" ? recordOf(note.schema) : null,
    views: note.kind === "collection" ? listOf(note.views) : null,
    attachments: note.attachments ?? [],
  };
}

function protocolNote(note: ConvertedNote): NonNullable<Params<"note.import">["notes"]>[number] {
  return {
    sourceId: note.sourceId,
    kind: note.kind,
    parentSourceId: note.parentSourceId,
    position: note.position,
    title: note.title,
    body: note.body,
    created: note.created,
    updated: note.updated,
    sourcePlain: note.sourcePlain,
    ...(note.props === undefined ? {} : { props: note.props }),
    ...(note.schema === undefined ? {} : { schema: note.schema }),
    ...(note.views === undefined ? {} : { views: note.views }),
    ...(note.attachments === undefined ? {} : { attachments: [...note.attachments] }),
  };
}

function emptyCounts(): ImportCounts {
  return {
    pages: 0,
    collections: 0,
    rows: 0,
    properties: [],
    propertyValues: [],
    relationEdges: [],
    attachments: 0,
    internalLinks: 0,
  };
}

function parseJson(value: string | null): unknown {
  if (value === null) return null;
  return JSON.parse(value) as unknown;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}
