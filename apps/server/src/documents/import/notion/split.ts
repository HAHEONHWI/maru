import { plainText } from "../plaintext.js";

export interface TextPiece {
  readonly markdown: string;
  readonly words: string;
}

/**
 * Pack block pieces into bodies of at most `limit` UTF-8 bytes (spec 0040 §3.4).
 * Pieces join with a blank line. A piece that is already over the limit is split
 * on a byte boundary, and that slice's words are its own plain text.
 */
export function packPieces(pieces: readonly TextPiece[], limit: number): TextPiece[] {
  const flat = pieces.flatMap((piece) => hardSplit(piece, limit));
  const packed: TextPiece[] = [];
  let markdown = "";
  let words = "";
  const flush = (): void => {
    if (markdown.length === 0 && words.length === 0) return;
    packed.push({ markdown, words });
    markdown = "";
    words = "";
  };
  for (const piece of flat) {
    const next = markdown.length === 0 ? piece.markdown : `${markdown}\n\n${piece.markdown}`;
    if (markdown.length > 0 && Buffer.byteLength(next) > limit) flush();
    if (markdown.length === 0) {
      markdown = piece.markdown;
      words = piece.words;
      continue;
    }
    markdown = `${markdown}\n\n${piece.markdown}`;
    words = words.length === 0 ? piece.words : `${words}\n${piece.words}`;
  }
  flush();
  return packed;
}

function hardSplit(piece: TextPiece, limit: number): TextPiece[] {
  const bytes = Buffer.from(piece.markdown);
  if (bytes.length <= limit) return [piece];
  const slices: TextPiece[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const end = cut(bytes, offset, limit);
    const markdown = bytes.subarray(offset, end).toString("utf8");
    slices.push({ markdown, words: plainText(markdown) });
    offset = end;
  }
  return slices;
}

function cut(bytes: Buffer, start: number, limit: number): number {
  let end = Math.min(start + limit, bytes.length);
  if (end >= bytes.length) return bytes.length;
  while (end > start) {
    const byte = bytes[end];
    if (byte === undefined || (byte & 0xc0) !== 0x80) break;
    end -= 1;
  }
  if (end === start) return Math.min(start + limit, bytes.length);
  return end;
}
