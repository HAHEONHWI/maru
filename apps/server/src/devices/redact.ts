import { redactStoredText } from "../tools/redact.js";

export const REDACTED = "[redacted]";

const PEM_BLOCK = /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g;
const TOKENS: readonly RegExp[] = [
  /\bgh[opusr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
/** A piped line shorter than this is not masked on its own: it would hide ordinary words. */
const LITERAL_MIN = 6;
/** The most piped pieces masked in one text, longest first, so a large piped file stays cheap. */
const PIECES_MAX = 500;

/**
 * Text from a device before a bot may read it. A key block is dropped whole, a known token shape is
 * masked, a line that names a secret is dropped, and every `literal` (the bytes piped into a command) is masked.
 */
export function redactDeviceText(text: string, literals: readonly string[] = []): string {
  let next = maskLiterals(text, literals);
  next = next.replace(PEM_BLOCK, REDACTED);
  for (const pattern of TOKENS) next = next.replace(pattern, REDACTED);
  return redactStoredText(next);
}

function maskLiterals(text: string, literals: readonly string[]): string {
  const pieces = piecesOf(literals);
  let next = text;
  for (const literal of pieces) next = next.split(literal).join(REDACTED);
  return maskCutPrefixes(next, pieces);
}

/**
 * A stream keeps a byte cap, so the end of a piped value can be cut off before the whole value matches.
 * A prefix of a piped value that runs to the end of the text is masked too.
 */
function maskCutPrefixes(text: string, pieces: readonly string[]): string {
  let next = text;
  for (const piece of pieces) {
    const head = piece.slice(0, LITERAL_MIN);
    let from = 0;
    while (from <= next.length - LITERAL_MIN) {
      const at = next.indexOf(head, from);
      if (at < 0) break;
      let length = LITERAL_MIN;
      while (length < piece.length && at + length < next.length && next.charCodeAt(at + length) === piece.charCodeAt(length)) {
        length += 1;
      }
      if (at + length === next.length && length < piece.length) {
        next = `${next.slice(0, at)}${REDACTED}`;
        break;
      }
      from = at + 1;
    }
  }
  return next;
}

/** Each piped value whole, then its lines, longest first so a line never breaks a longer match. */
function piecesOf(literals: readonly string[]): string[] {
  const pieces = new Set<string>();
  for (const literal of literals) {
    const whole = literal.trim();
    if (whole.length >= LITERAL_MIN) pieces.add(whole);
    for (const line of whole.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= LITERAL_MIN) pieces.add(trimmed);
    }
  }
  return [...pieces].sort((left, right) => right.length - left.length).slice(0, PIECES_MAX);
}
