export const STALL_MS = 10 * 60_000;

export interface Quiet {
  readonly mark: string;
  readonly at: number;
}

export function quietFor(marks: Map<string, Quiet>, id: string, mark: string, now: number, limitMs = STALL_MS): boolean {
  const seen = marks.get(id);
  if (seen === undefined || seen.mark !== mark) {
    marks.set(id, { mark, at: now });
    return false;
  }
  return now - seen.at >= limitMs;
}
