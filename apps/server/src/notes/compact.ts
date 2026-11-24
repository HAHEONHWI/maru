import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { loadNoteDoc } from "./docs.js";
import { readNoteRow, readNoteUpdates } from "./record.js";

/** Merge `ystate` and every update of one note. Callers own the transaction. */
export function compactNote(db: DatabaseSync, id: string): void {
  const row = readNoteRow(db, id);
  if (row === null) return;
  const updates = readNoteUpdates(db, id);
  const last = updates.at(-1);
  if (last === undefined) return;
  const doc = loadNoteDoc(row.ystate, updates.map((update) => update.bytes));
  const ystate = Y.encodeStateAsUpdate(doc);
  db.prepare("UPDATE notes SET ystate = ?, update_seq = ? WHERE id = ?").run(ystate, last.seq, id);
  db.prepare("DELETE FROM note_updates WHERE note = ? AND seq <= ?").run(id, last.seq);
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
