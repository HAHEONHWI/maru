import type { DatabaseSync } from "node:sqlite";
import type { EventFrame, Params, Result } from "@chaeyn/maru-protocol";
import * as Y from "yjs";
import { readBackupState } from "../backup/schedule.js";
import { appendEvent, newestSeq, withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import type { Hub, Subscriber } from "../protocol/hub.js";
import type { Caller } from "../protocol/dispatch.js";
import { NoteAudience } from "./audience.js";
import { decodeBase64Url, encodeBase64Url } from "./bytes.js";
import { compactNote } from "./compact.js";
import { readDataId } from "./data-id.js";
import { applyCollectionPlan, applyDocPatch, planCollection } from "./collections.js";
import { applyTextDiff } from "./text-diff.js";
import { deriveNote } from "./derive.js";
import { replaceProps } from "./derive-props.js";
import { recordDerivedRows } from "./links.js";
import { DocCache, loadNoteDoc } from "./docs.js";
import { BODY_LIMIT_BYTES, BODY_LIMIT_REASON, COMPACT_AT, DERIVE_MAX_WAIT_MS, DERIVE_QUIET_MS, PUSH_LIMIT_BYTES, PUSH_LIMIT_REASON, SYNC_LIMIT_BYTES } from "./limits.js";
import { connectionOf, originOf } from "./origin.js";
import { countNoteUpdates, listNoteRows, readNoteRow, readNoteUpdates, toNoteRecord, type NoteRow } from "./record.js";
import { bodyAfterWrite, listNoteRevisions, readNoteRevision, storeNoteRevision, textAfterRevert } from "./revisions.js";
import { moveNote, restoreSubtree, trashSubtree } from "./tree.js";

interface Dirty {
  readonly since: number;
  timer: ReturnType<typeof setTimeout>;
}

const stores = new WeakMap<DatabaseSync, NoteStore>();

export function noteStore(db: DatabaseSync, now: () => Date, hub: Hub): NoteStore {
  const existing = stores.get(db);
  if (existing !== undefined) return existing;
  const created = new NoteStore(db, now, hub);
  stores.set(db, created);
  return created;
}

export function closeNoteStore(db: DatabaseSync): void {
  const store = stores.get(db);
  if (store === undefined) return;
  store.close();
  stores.delete(db);
}

export function dropNoteConnection(db: DatabaseSync, connection: Subscriber): void {
  stores.get(db)?.drop(connection);
}

export function forgetNotes(db: DatabaseSync, ids: readonly string[]): void {
  stores.get(db)?.forget(ids);
}

class NoteStore {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;
  readonly #hub: Hub;
  readonly #docs = new DocCache();
  readonly #audience = new NoteAudience();
  readonly #createKeys = new Map<string, string>();
  readonly #pushKeys = new Map<string, number>();
  readonly #moveKeys = new Map<string, string>();
  readonly #trashKeys = new Map<string, string>();
  readonly #restoreKeys = new Map<string, string>();
  readonly #revertKeys = new Map<string, number>();
  readonly #dirty = new Map<string, Dirty>();
  #closed = false;

  constructor(db: DatabaseSync, now: () => Date, hub: Hub) {
    this.#db = db;
    this.#now = now;
    this.#hub = hub;
  }

  close(): void {
    this.#closed = true;
    for (const dirty of this.#dirty.values()) clearTimeout(dirty.timer);
    this.#dirty.clear();
    this.#docs.clear();
  }

  drop(connection: Subscriber): void {
    this.#audience.drop(connection);
  }

  forget(ids: readonly string[]): void {
    for (const id of ids) this.#docs.drop(id);
  }

  list(): Result<"note.list"> {
    return withTransaction(this.#db, () => ({
      notes: listNoteRows(this.#db).map((row) => toNoteRecord(row)),
      eventSeq: newestSeq(this.#db),
      dataId: readDataId(this.#db),
      backup: readBackup(this.#db),
    }));
  }

  create(params: Params<"note.create">, caller: Caller): Result<"note.create"> {
    const remembered = this.#createKeys.get(params.key);
    if (remembered !== undefined) {
      const row = readNoteRow(this.#db, remembered);
      if (row !== null) return toNoteRecord(row);
    }
    const existing = readNoteRow(this.#db, params.id);
    if (existing !== null) {
      this.#createKeys.set(params.key, params.id);
      return toNoteRecord(existing);
    }
    if (params.parent === params.id) throw new MethodError("conflict", "a note cannot be its own parent");
    if (params.parent !== null && readNoteRow(this.#db, params.parent) === null) {
      throw new MethodError("not_found", `no note ${params.parent}`);
    }
    const props = params.props === undefined ? {} : recordParam(params.props, "props");
    const schema = params.schema === undefined ? undefined : recordParam(params.schema, "schema");
    const title = params.title ?? "";
    const body = params.body ?? "";
    if (Buffer.byteLength(body) > BODY_LIMIT_BYTES) throw new MethodError("invalid_params", BODY_LIMIT_REASON);
    const doc = new Y.Doc({ gc: true });
    doc.transact(() => {
      doc.getText("title").insert(0, title);
      doc.getText("body").insert(0, body);
      replaceProps(doc.getMap("props"), props);
      if (schema !== undefined) replaceProps(doc.getMap("schema"), schema);
    });
    const derived = deriveNote(doc);
    if (Buffer.byteLength(derived.body) > BODY_LIMIT_BYTES) throw new MethodError("invalid_params", BODY_LIMIT_REASON);
    const at = this.#now().toISOString();
    const origin = originOf(caller);
    const pending: PendingUpdate[] = [];
    const plan = planCollection(
      this.#db,
      { id: params.id, kind: params.kind, parent: params.parent },
      doc,
      derived.props,
      (noteId) => this.#peekDoc(noteId),
    );
    for (const patch of plan.docPatches) {
      if (patch.id === params.id) applyDocPatch(doc, patch);
    }
    const ystate = Y.encodeStateAsUpdate(doc);
    const schemaJson = params.kind === "collection" ? derived.schema : null;
    const viewsJson = params.kind === "collection" ? derived.views : null;
    let propsJson = plan.props;
    withTransaction(this.#db, () => {
      this.#db
        .prepare(
          `INSERT INTO notes (
            id, kind, parent, position, title, body, props, "schema", views,
            ystate, update_seq, created, updated, updated_by, trashed_at, derived_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?)`,
        )
        .run(
          params.id,
          params.kind,
          params.parent,
          params.position,
          derived.title,
          derived.body,
          propsJson,
          schemaJson,
          viewsJson,
          ystate,
          at,
          at,
          origin,
          at,
        );
      propsJson = applyCollectionPlan(
        this.#db,
        { id: params.id, parent: params.parent },
        plan,
        at,
        (noteId, change) => {
          if (noteId === params.id) return;
          this.#stageDoc(noteId, change, pending);
        },
        (noteId, before) => {
          recordDerivedRows(this.#db, noteId, before);
        },
      );
      if (propsJson !== plan.props) this.#db.prepare("UPDATE notes SET props = ? WHERE id = ?").run(propsJson, params.id);
      appendEvent(this.#db, { type: "note", ref: params.id, createdAt: at });
      recordDerivedRows(this.#db, params.id, null);
    });
    this.#applyPending(pending);
    this.#createKeys.set(params.key, params.id);
    this.#docs.insert(params.id, doc, this.#now().getTime());
    this.#hub.flush();
    return {
      id: params.id,
      kind: params.kind,
      parent: params.parent,
      position: params.position,
      title: derived.title,
      props: JSON.parse(propsJson) as unknown,
      schema: schemaJson === null ? null : (JSON.parse(schemaJson) as unknown),
      views: viewsJson === null ? null : (JSON.parse(viewsJson) as unknown),
      updateSeq: 0,
      updated: at,
      trashedAt: null,
    };
  }

  sync(params: Params<"note.sync">): Result<"note.sync"> {
    const notes: Result<"note.sync">["notes"][number][] = [];
    for (const item of params.notes) {
      const entry = this.#syncOne(item.id, item.stateVector);
      if (notes.length > 0 && Buffer.byteLength(JSON.stringify({ notes: [...notes, entry] })) > SYNC_LIMIT_BYTES) break;
      notes.push(entry);
    }
    return { notes };
  }

  push(params: Params<"note.push">, caller: Caller): Result<"note.push"> {
    const remembered = this.#pushKeys.get(params.key);
    if (remembered !== undefined) return { seq: remembered };
    const bytes = decodeBase64Url(params.update);
    if (bytes.byteLength === 0) throw new MethodError("invalid_params", "update is empty");
    if (bytes.byteLength > PUSH_LIMIT_BYTES) throw new MethodError("invalid_params", PUSH_LIMIT_REASON);
    if (readNoteRow(this.#db, params.id) === null) throw new MethodError("not_found", `no note ${params.id}`);
    const now = this.#now();
    const current = this.#current(params.id, now.getTime());
    const trial = new Y.Doc({ gc: true });
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(current));
    try {
      Y.applyUpdate(trial, bytes);
    } catch (error) {
      throw new MethodError("invalid_params", "update is not a Yjs document update", { cause: error });
    }
    const beforeDerived = deriveNote(current);
    const derived = deriveNote(trial);
    if (Buffer.byteLength(derived.body) > BODY_LIMIT_BYTES) throw new MethodError("invalid_params", BODY_LIMIT_REASON);
    const at = now.toISOString();
    const origin = originOf(caller);
    const seq = withTransaction(this.#db, () => {
      const inserted = insertUpdate(this.#db, params.id, bytes, origin, at);
      if (
        params.author !== undefined &&
        (beforeDerived.body !== derived.body || beforeDerived.props !== derived.props)
      ) {
        storeNoteRevision(this.#db, {
          noteId: params.id,
          body: beforeDerived.body,
          props: beforeDerived.props,
          author: params.author,
          at,
          writeSeq: inserted,
        });
      }
      this.#db
        .prepare("UPDATE notes SET update_seq = ?, updated = ?, updated_by = ? WHERE id = ?")
        .run(inserted, at, origin, params.id);
      if (countNoteUpdates(this.#db, params.id) >= COMPACT_AT) compactNote(this.#db, params.id);
      return inserted;
    });
    this.#pushKeys.set(params.key, seq);
    try {
      Y.applyUpdate(current, bytes);
    } catch {
      this.#docs.drop(params.id);
    }
    this.#publish(params.id, bytes, origin, caller);
    this.#mark(params.id);
    return { seq };
  }

  open(params: Params<"note.open">, caller: Caller) {
    this.#require(params.id);
    const connection = connectionOf(caller);
    if (connection !== null) this.#audience.open(params.id, connection);
    return {};
  }

  closeNote(params: Params<"note.close">, caller: Caller) {
    this.#require(params.id);
    const connection = connectionOf(caller);
    if (connection !== null) this.#audience.close(params.id, connection);
    return {};
  }

  move(params: Params<"note.move">, caller: Caller): Result<"note.move"> {
    const remembered = this.#rememberedRow(this.#moveKeys, params.key);
    if (remembered !== null) return remembered;
    const row = moveNote(this.#db, params.id, params.parent, params.position, this.#now().toISOString(), originOf(caller));
    this.#moveKeys.set(params.key, params.id);
    this.#hub.flush();
    return toNoteRecord(row);
  }

  trash(params: Params<"note.trash">, caller: Caller): Result<"note.trash"> {
    const remembered = this.#rememberedRow(this.#trashKeys, params.key);
    if (remembered !== null) return remembered;
    const row = trashSubtree(this.#db, params.id, this.#now().toISOString(), originOf(caller));
    this.#trashKeys.set(params.key, params.id);
    this.#hub.flush();
    return toNoteRecord(row);
  }

  restore(params: Params<"note.restore">, caller: Caller): Result<"note.restore"> {
    const remembered = this.#rememberedRow(this.#restoreKeys, params.key);
    if (remembered !== null) return remembered;
    const row = restoreSubtree(this.#db, params.id, this.#now().toISOString(), originOf(caller));
    this.#restoreKeys.set(params.key, params.id);
    this.#hub.flush();
    return toNoteRecord(row);
  }

  revisions(params: Params<"note.revisions">): Result<"note.revisions"> {
    this.#require(params.id);
    return { revisions: listNoteRevisions(this.#db, params.id) };
  }

  revert(params: Params<"note.revert">, caller: Caller): Result<"note.revert"> {
    const remembered = this.#revertKeys.get(params.key);
    if (remembered !== undefined) return { seq: remembered };
    const row = this.#require(params.id);
    const revision = readNoteRevision(this.#db, params.id, params.revision);
    if (revision === null) throw new MethodError("not_found", `no revision ${params.revision}`);
    const current = this.#current(params.id, this.#now().getTime());
    const body = current.getText("body").toJSON();
    const next = textAfterRevert(revision.body, bodyAfterWrite(this.#db, params.id, revision.id), body);
    if (next === body) {
      this.#revertKeys.set(params.key, row.updateSeq);
      return { seq: row.updateSeq };
    }
    const trial = new Y.Doc({ gc: true });
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(current));
    const vector = Y.encodeStateVector(trial);
    applyTextDiff(trial.getText("body"), next);
    const update = Y.encodeStateAsUpdate(trial, vector);
    if (update.byteLength === 0) {
      this.#revertKeys.set(params.key, row.updateSeq);
      return { seq: row.updateSeq };
    }
    const pushed = this.push({ id: params.id, update: encodeBase64Url(update), key: params.key }, caller);
    this.#revertKeys.set(params.key, pushed.seq);
    return pushed;
  }

  #rememberedRow(keys: ReadonlyMap<string, string>, key: string): Result<"note.move"> | null {
    const id = keys.get(key);
    if (id === undefined) return null;
    const row = readNoteRow(this.#db, id);
    return row === null ? null : toNoteRecord(row);
  }

  #require(id: string): NoteRow {
    const row = readNoteRow(this.#db, id);
    if (row === null) throw new MethodError("not_found", `no note ${id}`);
    return row;
  }

  #current(id: string, now: number): Y.Doc {
    return this.#docs.get(id, now, () => {
      const row = readNoteRow(this.#db, id);
      if (row === null) throw new MethodError("not_found", `no note ${id}`);
      const updates = readNoteUpdates(this.#db, id).map((update) => update.bytes);
      return loadNoteDoc(row.ystate, updates);
    });
  }

  #syncOne(id: string, stateVector: string): Result<"note.sync">["notes"][number] {
    if (readNoteRow(this.#db, id) === null) throw new MethodError("not_found", `no note ${id}`);
    const doc = this.#current(id, this.#now().getTime());
    const vector = decodeBase64Url(stateVector);
    let update: Uint8Array;
    try {
      update = vector.byteLength === 0 ? Y.encodeStateAsUpdate(doc) : Y.encodeStateAsUpdate(doc, vector);
    } catch (error) {
      throw new MethodError("invalid_params", "stateVector is not a Yjs state vector", { cause: error });
    }
    return {
      id,
      update: encodeBase64Url(update),
      stateVector: encodeBase64Url(Y.encodeStateVector(doc)),
    };
  }

  #publish(id: string, bytes: Uint8Array, origin: string, caller: Caller): void {
    const frame: EventFrame = {
      event: "note.update",
      seq: newestSeq(this.#db),
      data: { id, update: encodeBase64Url(bytes), origin },
    };
    for (const listener of this.#audience.listeners(id, connectionOf(caller))) this.#hub.deliver(listener, frame);
  }

  #mark(id: string): void {
    if (this.#closed) return;
    const now = this.#now().getTime();
    const existing = this.#dirty.get(id);
    if (existing === undefined) {
      this.#arm(id, now, DERIVE_QUIET_MS);
      return;
    }
    clearTimeout(existing.timer);
    const elapsed = now - existing.since;
    if (elapsed >= DERIVE_MAX_WAIT_MS) {
      this.#dirty.delete(id);
      this.#derive(id);
      return;
    }
    this.#arm(id, existing.since, Math.min(DERIVE_QUIET_MS, DERIVE_MAX_WAIT_MS - elapsed));
  }

  #arm(id: string, since: number, wait: number): void {
    const timer = setTimeout(() => {
      this.#dirty.delete(id);
      this.#derive(id);
    }, wait);
    timer.unref();
    this.#dirty.set(id, { since, timer });
  }

  #derive(id: string, followChildren = true): void {
    if (this.#closed) return;
    const row = readNoteRow(this.#db, id);
    if (row === null) return;
    const doc = this.#current(id, this.#now().getTime());
    const derived = deriveNote(doc);
    const previous = { title: row.title, body: row.body, props: row.props };
    const at = this.#now().toISOString();
    const pending: PendingUpdate[] = [];
    const plan = planCollection(this.#db, row, doc, derived.props, (noteId) => (noteId === id ? doc : this.#peekDoc(noteId)));
    const schema = row.kind === "collection" ? derived.schema : null;
    const views = row.kind === "collection" ? derived.views : null;
    let props = plan.props;
    let children: string[] = [];
    withTransaction(this.#db, () => {
      props = applyCollectionPlan(
        this.#db,
        row,
        plan,
        at,
        (noteId, change) => {
          this.#stageDoc(noteId, change, pending);
        },
        (noteId, before) => {
          recordDerivedRows(this.#db, noteId, before);
        },
      );
      const textChanged = row.title !== derived.title || row.body !== derived.body || row.props !== props;
      if (textChanged || row.schema !== schema || row.views !== views) {
        this.#db
          .prepare('UPDATE notes SET title = ?, body = ?, props = ?, "schema" = ?, views = ?, derived_at = ? WHERE id = ?')
          .run(derived.title, derived.body, props, schema, views, at, id);
        appendEvent(this.#db, { type: "note", ref: id, createdAt: at });
      }
      if (textChanged) recordDerivedRows(this.#db, id, previous);
      if (followChildren && row.kind === "collection" && row.schema !== schema) children = childIds(this.#db, id);
    });
    this.#applyPending(pending);
    const marked = new Set<string>();
    for (const patch of plan.docPatches) {
      if (patch.id === id || marked.has(patch.id)) continue;
      marked.add(patch.id);
      this.#mark(patch.id);
    }
    for (const child of children) this.#derive(child, false);
    this.#hub.flush();
  }

  #peekDoc(id: string): Y.Doc | null {
    if (readNoteRow(this.#db, id) === null) return null;
    return this.#current(id, this.#now().getTime());
  }

  /** Stage a Yjs edit on a copy. The cached document changes only after commit. */
  #stageDoc(id: string, change: (doc: Y.Doc) => void, pending: PendingUpdate[]): void {
    const row = readNoteRow(this.#db, id);
    if (row === null) return;
    const current = this.#current(id, this.#now().getTime());
    const trial = new Y.Doc({ gc: true });
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(current));
    for (const item of pending) {
      if (item.id === id) Y.applyUpdate(trial, item.bytes);
    }
    const before = Y.encodeStateVector(trial);
    change(trial);
    const update = Y.encodeStateAsUpdate(trial, before);
    if (update.byteLength === 0) return;
    const at = this.#now().toISOString();
    const seq = insertUpdate(this.#db, id, update, row.updatedBy, at);
    this.#db.prepare("UPDATE notes SET update_seq = ?, updated = ?, updated_by = ? WHERE id = ?").run(seq, at, row.updatedBy, id);
    pending.push({ id, bytes: update, origin: row.updatedBy, current });
  }

  #applyPending(pending: readonly PendingUpdate[]): void {
    for (const item of pending) {
      try {
        Y.applyUpdate(item.current, item.bytes);
      } catch {
        this.#docs.drop(item.id);
      }
      this.#publish(item.id, item.bytes, item.origin, { kind: "local" });
    }
  }
}

interface PendingUpdate {
  readonly id: string;
  readonly bytes: Uint8Array;
  readonly origin: string;
  readonly current: Y.Doc;
}

function childIds(db: DatabaseSync, parent: string): string[] {
  return db
    .prepare("SELECT id FROM notes WHERE parent = ? ORDER BY position, id")
    .all(parent)
    .map((row) => text(row, "id"));
}

function insertUpdate(db: DatabaseSync, id: string, bytes: Uint8Array, origin: string, at: string): number {
  const row = db
    .prepare('INSERT INTO note_updates (note, "update", origin, created) VALUES (?, ?, ?, ?) RETURNING seq')
    .get(id, bytes, origin, at);
  const seq = row?.seq;
  if (typeof seq !== "number") throw new Error("note update insert failed");
  return seq;
}

function readBackup(db: DatabaseSync): { at: string | null; notesSeq: number } {
  return readBackupState(db);
}

function recordParam(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MethodError("invalid_params", `${name} is an object`);
  }
  return Object.fromEntries(Object.entries(value));
}
