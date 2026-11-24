import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { appendEvent, withTransaction } from "../../db/database.js";
import { MethodError } from "../../protocol/errors.js";
import { applyCollectionPlan, applyDocPatch, planCollection, type CollectionPlan } from "../collections.js";
import { deriveNote, type Derived } from "../derive.js";
import { replaceJsonArray, replaceProps, stableJson } from "../derive-props.js";
import { loadNoteDoc } from "../docs.js";
import { recordDerivedRows } from "../links.js";
import { BODY_LIMIT_BYTES, BODY_LIMIT_REASON } from "../limits.js";
import { readNoteRow, readNoteUpdates, type NoteRow } from "../record.js";
import { storeNoteRevision } from "../revisions.js";

/** Columns an import wants on one note. Dates come from the source. */
export interface NoteDraft {
  readonly id: string;
  readonly kind: "page" | "collection";
  readonly parent: string | null;
  readonly position: string;
  readonly title: string;
  readonly body: string;
  readonly props: Record<string, unknown>;
  readonly schema: Record<string, unknown> | null;
  readonly views: readonly unknown[] | null;
  readonly created: string;
  readonly updated: string;
  readonly author: string;
}

export interface ShapedNote {
  readonly title: string;
  readonly body: string;
  readonly props: string;
  readonly schema: string | null;
  readonly views: string | null;
}

export type WriteEffect = "created" | "updated" | "rewritten" | "unchanged";

/**
 * Insert or update one imported note. A caller that already holds a transaction
 * commits this write with the rest of the batch. `revise` stores a revision
 * when an existing note's body or props change. Link rewrites pass `revise`
 * false: the row changes, and created/updated counts do not move.
 */
export function writeImportedNote(
  db: DatabaseSync,
  draft: NoteDraft,
  options: { readonly revise: boolean; readonly at: string },
): WriteEffect {
  if (Buffer.byteLength(draft.body) > BODY_LIMIT_BYTES) throw new MethodError("invalid_params", BODY_LIMIT_REASON);
  return withTransaction(db, () => writeNote(db, draft, options));
}

/** The columns `writeImportedNote` would store, without writing. */
export function noteShape(db: DatabaseSync, draft: NoteDraft): ShapedNote {
  const docs: Y.Doc[] = [];
  try {
    const doc = new Y.Doc({ gc: true });
    docs.push(doc);
    fill(doc, draft);
    return shape(db, draft, doc, docs).columns;
  } finally {
    destroyAll(docs);
  }
}

function writeNote(
  db: DatabaseSync,
  draft: NoteDraft,
  options: { readonly revise: boolean; readonly at: string },
): WriteEffect {
  const existing = readNoteRow(db, draft.id);
  if (existing === null) return insertNote(db, draft, options.at);
  return updateNote(db, existing, draft, options);
}

function insertNote(db: DatabaseSync, draft: NoteDraft, at: string): WriteEffect {
  const docs: Y.Doc[] = [];
  try {
    const doc = new Y.Doc({ gc: true });
    docs.push(doc);
    fill(doc, draft);
    const shaped = shape(db, draft, doc, docs);
    assertBody(shaped.derived.body);
    const ystate = Y.encodeStateAsUpdate(doc);
    db.prepare(
      `INSERT INTO notes (
        id, kind, parent, position, title, body, props, "schema", views,
        ystate, update_seq, created, updated, updated_by, trashed_at, derived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?)`,
    ).run(
      draft.id,
      draft.kind,
      draft.parent,
      draft.position,
      shaped.columns.title,
      shaped.columns.body,
      shaped.columns.props,
      shaped.columns.schema,
      shaped.columns.views,
      ystate,
      draft.created,
      draft.updated,
      draft.author,
      at,
    );
    const props = applyPlan(db, draft, shaped.plan, at);
    if (props !== shaped.columns.props) db.prepare("UPDATE notes SET props = ? WHERE id = ?").run(props, draft.id);
    appendEvent(db, { type: "note", ref: draft.id, createdAt: at });
    recordDerivedRows(db, draft.id, null);
    return "created";
  } finally {
    destroyAll(docs);
  }
}

function updateNote(
  db: DatabaseSync,
  row: NoteRow,
  draft: NoteDraft,
  options: { readonly revise: boolean; readonly at: string },
): WriteEffect {
  const docs: Y.Doc[] = [];
  try {
    const current = loadNoteDoc(
      row.ystate,
      readNoteUpdates(db, row.id).map((item) => item.bytes),
    );
    docs.push(current);
    const trial = new Y.Doc({ gc: true });
    docs.push(trial);
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(current));
    const vector = Y.encodeStateVector(trial);
    fill(trial, draft);
    const shaped = shape(db, draft, trial, docs);
    assertBody(shaped.derived.body);
    if (sameColumns(row, draft, shaped.columns) && planIsQuiet(shaped.plan)) return "unchanged";
    const bytes = Y.encodeStateAsUpdate(trial, vector);
    const before = { title: row.title, body: row.body, props: row.props };
    let seq = row.updateSeq;
    if (bytes.byteLength > 0) seq = insertUpdate(db, row.id, bytes, draft.author, options.at);
    db.prepare(
      `UPDATE notes SET
        kind = ?, parent = ?, position = ?, title = ?, body = ?, props = ?,
        "schema" = ?, views = ?, update_seq = ?, created = ?, updated = ?,
        updated_by = ?, derived_at = ?
      WHERE id = ?`,
    ).run(
      draft.kind,
      draft.parent,
      draft.position,
      shaped.columns.title,
      shaped.columns.body,
      shaped.columns.props,
      shaped.columns.schema,
      shaped.columns.views,
      seq,
      draft.created,
      draft.updated,
      draft.author,
      options.at,
      draft.id,
    );
    const props = applyPlan(db, draft, shaped.plan, options.at);
    if (props !== shaped.columns.props) db.prepare("UPDATE notes SET props = ? WHERE id = ?").run(props, draft.id);
    const bodyChanged = before.body !== shaped.columns.body;
    const propsChanged = before.props !== props;
    if (options.revise && bytes.byteLength > 0 && (bodyChanged || propsChanged)) {
      storeNoteRevision(db, {
        noteId: draft.id,
        body: before.body,
        props: before.props,
        author: draft.author,
        at: options.at,
        writeSeq: seq,
      });
    }
    appendEvent(db, { type: "note", ref: draft.id, createdAt: options.at });
    recordDerivedRows(db, draft.id, before);
    return options.revise ? "updated" : "rewritten";
  } finally {
    destroyAll(docs);
  }
}

function fill(doc: Y.Doc, draft: NoteDraft): void {
  doc.transact(() => {
    replaceText(doc, "title", draft.title);
    replaceText(doc, "body", draft.body);
    replaceProps(doc.getMap("props"), draft.props);
    if (draft.kind === "collection") {
      replaceProps(doc.getMap("schema"), draft.schema ?? {});
      replaceJsonArray(doc.getArray("views"), draft.views ?? []);
    }
  });
}

function shape(
  db: DatabaseSync,
  draft: NoteDraft,
  doc: Y.Doc,
  docs: Y.Doc[],
): { readonly columns: ShapedNote; readonly plan: CollectionPlan; readonly derived: Derived } {
  const readDoc = (id: string): Y.Doc | null => {
    const row = readNoteRow(db, id);
    if (row === null) return null;
    const loaded = loadNoteDoc(
      row.ystate,
      readNoteUpdates(db, id).map((item) => item.bytes),
    );
    docs.push(loaded);
    return loaded;
  };
  let derived = deriveNote(doc);
  const plan = planCollection(
    db,
    { id: draft.id, kind: draft.kind, parent: draft.parent },
    doc,
    derived.props,
    readDoc,
  );
  let patched = false;
  for (const patch of plan.docPatches) {
    if (patch.id !== draft.id) continue;
    applyDocPatch(doc, patch);
    patched = true;
  }
  if (patched) derived = deriveNote(doc);
  const columns: ShapedNote = {
    title: derived.title,
    body: derived.body,
    props: plan.props,
    schema: draft.kind === "collection" ? derived.schema : null,
    views: draft.kind === "collection" ? derived.views : null,
  };
  return { columns, plan, derived };
}

function applyPlan(db: DatabaseSync, draft: NoteDraft, plan: CollectionPlan, at: string): string {
  return applyCollectionPlan(
    db,
    { id: draft.id, parent: draft.parent },
    plan,
    at,
    (noteId, change) => {
      if (noteId === draft.id) return;
      const row = readNoteRow(db, noteId);
      if (row === null) return;
      const current = loadNoteDoc(
        row.ystate,
        readNoteUpdates(db, noteId).map((item) => item.bytes),
      );
      const trial = new Y.Doc({ gc: true });
      try {
        Y.applyUpdate(trial, Y.encodeStateAsUpdate(current));
        const vector = Y.encodeStateVector(trial);
        change(trial);
        const bytes = Y.encodeStateAsUpdate(trial, vector);
        if (bytes.byteLength === 0) return;
        const seq = insertUpdate(db, noteId, bytes, draft.author, at);
        db.prepare("UPDATE notes SET update_seq = ?, updated = ?, updated_by = ? WHERE id = ?").run(
          seq,
          at,
          draft.author,
          noteId,
        );
      } finally {
        trial.destroy();
        current.destroy();
      }
    },
    (noteId, before) => {
      recordDerivedRows(db, noteId, before);
    },
  );
}

function sameColumns(row: NoteRow, draft: NoteDraft, columns: ShapedNote): boolean {
  return (
    row.kind === draft.kind &&
    row.parent === draft.parent &&
    row.position === draft.position &&
    row.title === columns.title &&
    row.body === columns.body &&
    row.props === columns.props &&
    row.schema === columns.schema &&
    row.views === columns.views &&
    row.created === draft.created &&
    row.updated === draft.updated
  );
}

function planIsQuiet(plan: CollectionPlan): boolean {
  return (
    !plan.fillReverse &&
    plan.links.length === 0 &&
    plan.columns.length === 0 &&
    plan.docPatches.length === 0 &&
    plan.affected.length === 0
  );
}

function replaceText(doc: Y.Doc, name: string, value: string): void {
  const text = doc.getText(name);
  if (text.toJSON() === value) return;
  if (text.length > 0) text.delete(0, text.length);
  if (value.length > 0) text.insert(0, value);
}

function assertBody(body: string): void {
  if (Buffer.byteLength(body) > BODY_LIMIT_BYTES) throw new MethodError("invalid_params", BODY_LIMIT_REASON);
}

function insertUpdate(db: DatabaseSync, id: string, bytes: Uint8Array, origin: string, at: string): number {
  const row = db
    .prepare('INSERT INTO note_updates (note, "update", origin, created) VALUES (?, ?, ?, ?) RETURNING seq')
    .get(id, bytes, origin, at);
  const seq = row?.seq;
  if (typeof seq !== "number") throw new Error("note update insert failed");
  return seq;
}

function destroyAll(docs: readonly Y.Doc[]): void {
  for (const doc of docs) doc.destroy();
}

/** Stable JSON of a plain object. Non-objects become `{}`. */
export function propsJson(value: unknown): string {
  return stableJson(recordOf(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
