import { redactStoredText } from "../tools/redact.js";
import type { TranscriptRow } from "./transcript.js";

export type StoredRow =
  | { readonly kind: "user" | "assistant"; readonly text: string }
  | {
      readonly kind: "step";
      readonly callId: string;
      readonly tool: string;
      readonly summary: string;
      readonly status: "running" | "done" | "failed";
    };

export interface RowChange {
  readonly type: "insert" | "update";
  readonly index: number;
  readonly row: StoredRow;
}

const STEP_STATUS = { running: "running", done: "done", error: "failed" } as const;

export function storedRow(row: TranscriptRow): StoredRow {
  if (row.kind !== "step") return { kind: row.kind, text: redactStoredText(row.text) };
  return {
    kind: "step",
    callId: row.id,
    tool: redactStoredText(row.tool),
    summary: redactStoredText(row.summary),
    status: STEP_STATUS[row.state],
  };
}

function sameStep(before: TranscriptRow | undefined, after: TranscriptRow): boolean {
  return before !== undefined && before.kind === "step" && after.kind === "step" && before.state === after.state;
}

export function rowChanges(
  before: readonly TranscriptRow[],
  after: readonly TranscriptRow[],
  stored: number,
): readonly RowChange[] {
  const changes: RowChange[] = [];
  after.forEach((row, index) => {
    if (index >= stored) {
      changes.push({ type: "insert", index, row: storedRow(row) });
      return;
    }
    if (row.kind !== "step" || sameStep(before[index], row)) return;
    changes.push({ type: "update", index, row: storedRow(row) });
  });
  return changes;
}
