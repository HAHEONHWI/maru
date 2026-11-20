export type TranscriptRow =
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "assistant"; readonly text: string }
  | {
      readonly kind: "step";
      readonly id: string;
      readonly tool: string;
      readonly summary: string;
      readonly state: "running" | "done" | "error";
    };

export interface TranscriptState {
  readonly rows: readonly TranscriptRow[];
  readonly turnEnded: boolean;
  readonly rest: string;
}

export const EMPTY_TRANSCRIPT: TranscriptState = { rows: [], turnEnded: false, rest: "" };

export type TranscriptFollower = (state: TranscriptState, chunk: string) => TranscriptState;

export function splitLines(rest: string, chunk: string): { readonly lines: readonly string[]; readonly rest: string } {
  const parts = `${rest}${chunk}`.split("\n");
  const tail = parts.pop() ?? "";
  return { lines: parts, rest: tail };
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}
