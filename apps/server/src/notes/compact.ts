import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { loadNoteDoc } from "./docs.js";
import { readNoteRow, readNoteUpdates } from "./record.js";
import { keptUpdateSeq } from "./revisions.js";

/**
 * Merge `ystate` and every update of one note. Callers own the transaction.
 * An update that a revision still names stays, with the state before it folded
 * into `ystate`, so revert can still see that write after compaction.
 */
export function compactNote(db: DatabaseSync, id: string): void {
  const row = readNoteRow(db, id);
  if (row === null) return;
  const updates = readNoteUpdates(db, id);
  const last = updates.at(-1);
  if (last === undefined) return;
  const keep = keptUpdateSeq(db, id);
  const anchor = keep !== null && updates.some((update) => update.seq === keep) ? keep : null;
  const prior = anchor === null ? updates : updates.filter((update) => update.seq < anchor);
  const doc = loadNoteDoc(row.ystate, prior.map((update) => update.bytes));
  const ystate = Y.encodeStateAsUpdate(doc);
  db.prepare("UPDATE notes SET ystate = ?, update_seq = ? WHERE id = ?").run(ystate, last.seq, id);
  const limit = anchor === null ? last.seq + 1 : anchor;
  db.prepare("DELETE FROM note_updates WHERE note = ? AND seq < ?").run(id, limit);
}

/** Compact every note that still has updates. The daily job uses this. */
export function compactPending(db: DatabaseSync): void {
  const rows = db.prepare("SELECT DISTINCT note FROM note_updates").all();
  for (const row of rows) {
    const id = text(row, "note");
    withTransaction(db, () => {
      compactNote(db, id);
    });
  }
}
