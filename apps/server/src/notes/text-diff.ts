import type * as Y from "yjs";

/**
 * Replace the text of a Y.Text with `next`, deleting and inserting only the
 * span that changed. Edits outside that span still merge.
 */
export function applyTextDiff(text: Y.Text, next: string): void {
  const current = text.toJSON();
  if (current === next) return;
  let start = 0;
  const startLimit = Math.min(current.length, next.length);
  while (start < startLimit && current[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < current.length - start &&
    end < next.length - start &&
    current[current.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end += 1;
  }
  const remove = current.length - start - end;
  if (remove > 0) text.delete(start, remove);
  const insert = next.slice(start, next.length - end);
  if (insert.length > 0) text.insert(start, insert);
}
