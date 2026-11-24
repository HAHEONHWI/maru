import { whitespaceNormalize } from "./plaintext.js";

const SOURCE_LINK = /\[([^\]]*)\]\(maru:\/\/source\/([^)#\s]+)(#[^)\s]*)?\)/g;
const NOTE_LINK = /\[([^\]]*)\]\(maru:\/\/note\/([^)#\s]+)(#[^)\s]*)?\)/g;

/** A Markdown link whose target is still a source id. */
export function sourceLink(label: string, sourceId: string, heading?: string): string {
  const suffix = heading === undefined || heading.length === 0 ? "" : `#${heading}`;
  return `[${label}](maru://source/${encodeURIComponent(sourceId)}${suffix})`;
}

/** The stored id form (spec 0040 §2.4). */
export function noteLink(label: string, noteId: string, heading?: string): string {
  const suffix = heading === undefined || heading.length === 0 ? "" : `#${heading}`;
  return `[${label}](maru://note/${noteId}${suffix})`;
}

function decodeSource(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function headingOf(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length < 2) return undefined;
  return raw.slice(1);
}

/** Rewrite imported targets to `maru://note/<id>`. Unknown targets stay. */
export function resolveSourceLinks(body: string, sourceToNote: ReadonlyMap<string, string>): string {
  SOURCE_LINK.lastIndex = 0;
  return body.replace(SOURCE_LINK, (full, label: string, encoded: string, hash: string | undefined) => {
    const sourceId = decodeSource(encoded);
    if (sourceId === null) return full;
    const noteId = sourceToNote.get(sourceId);
    if (noteId === undefined) return full;
    return noteLink(label, noteId, headingOf(hash));
  });
}

/**
 * Source links and note links of known targets both become `maru://note/<id>`,
 * then whitespace is collapsed. Two imports of the same words compare equal.
 */
export function canonicalBody(body: string, sourceToNote: ReadonlyMap<string, string>): string {
  const resolved = resolveSourceLinks(body, sourceToNote);
  NOTE_LINK.lastIndex = 0;
  return whitespaceNormalize(resolved);
}

export interface UnresolvedLink {
  readonly label: string;
  readonly target: string;
}

/** Source links still in a body after resolution. */
export function unresolvedSourceLinks(body: string): UnresolvedLink[] {
  const found: UnresolvedLink[] = [];
  SOURCE_LINK.lastIndex = 0;
  for (const match of body.matchAll(SOURCE_LINK)) {
    const label = match[1] ?? "";
    const encoded = match[2] ?? "";
    const target = decodeSource(encoded);
    if (target !== null) found.push({ label, target });
  }
  return found;
}

/** Note links and leftover source links, for the report's internal-link count. */
export function internalLinkCount(body: string): number {
  const notes = body.match(/maru:\/\/note\//g);
  const sources = body.match(/maru:\/\/source\//g);
  return (notes?.length ?? 0) + (sources?.length ?? 0);
}
