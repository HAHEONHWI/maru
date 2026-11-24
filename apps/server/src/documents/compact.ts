import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { loadDocumentDoc } from "./docs.js";
import { readDocumentRow, readDocumentUpdates } from "./record.js";
import { keptUpdateSeq } from "./revisions.js";

/**
 * Merge `ystate` and every update of one document. Callers own the transaction.
 * An update that a revision still names stays, with the state before it folded
 * into `ystate`, so revert can still see that write after compaction.
 */
export function compactDocument(db: DatabaseSync, id: string): void {
  const row = readDocumentRow(db, id);
  if (row === null) return;
  const updates = readDocumentUpdates(db, id);
  const last = updates.at(-1);
  if (last === undefined) return;
  const keep = keptUpdateSeq(db, id);
  const anchor = keep !== null && updates.some((update) => update.seq === keep) ? keep : null;
  const prior = anchor === null ? updates : updates.filter((update) => update.seq < anchor);
  const doc = loadDocumentDoc(row.ystate, prior.map((update) => update.bytes));
  const ystate = Y.encodeStateAsUpdate(doc);
  db.prepare("UPDATE documents SET ystate = ?, update_seq = ? WHERE id = ?").run(ystate, last.seq, id);
  const limit = anchor === null ? last.seq + 1 : anchor;
  db.prepare("DELETE FROM document_updates WHERE document = ? AND seq < ?").run(id, limit);
}

/** Compact every document that still has updates. The daily job uses this. */
export function compactPending(db: DatabaseSync): void {
  const rows = db.prepare("SELECT DISTINCT document FROM document_updates").all();
  for (const row of rows) {
    const id = text(row, "document");
    withTransaction(db, () => {
      compactDocument(db, id);
    });
  }
}
