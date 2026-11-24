/** Collapse every whitespace run, including newlines, to one space. */
export function whitespaceNormalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const MARKUP = new Set(["\\", "`", "*", "_", "[", "]", "~", "|"]);

/**
 * Words of a Markdown body (spec 0040 §7.5). Markup and link targets are
 * dropped. The source side is already plain; both sides are normalized.
 * Notion import adds equations, tables, callouts, toggles, and task lists.
 * Code and math are kept whole. A backslash escape is a literal character,
 * so it is restored after the markup characters are stripped.
 */
export function plainText(markdown: string): string {
  const saved: string[] = [];
  let text = markdown.replace(/(`{3,})[^\n]*\n([\s\S]*?)\1/g, (_match, _fence: string, code: string) => hold(saved, code));
  text = text.replace(/`([^`]*)`/g, (_match, code: string) => hold(saved, code));
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_match, code: string) => hold(saved, code));
  text = text.replace(/\$([^$\n]+)\$/g, (_match, code: string) => hold(saved, code));
  text = text.replace(/\\(.)/g, (match, char: string) => (MARKUP.has(char) ? hold(saved, char) : match));
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/<\/?(?:details|summary)\s*>/gi, " ");
  text = text.replace(/<br\s*\/?>/gi, " ");
  text = text.replace(/^>\s*\[!info\]\s?/gm, "");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*[-+]\s+\[[ xX]\]\s+/gm, "");
  text = text.replace(/^\s*[-+]\s+/gm, "");
  text = text.replace(/^\s*\d+\.\s+/gm, "");
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, " ");
  text = text.replace(/^[ \t|:-]+$/gm, (line) => (line.includes("|") && line.includes("---") ? " " : line));
  text = text.replace(/\|/g, " ");
  text = text.replace(/[*_~]/g, "");
  return whitespaceNormalize(restore(saved, text));
}

function hold(saved: string[], value: string): string {
  const token = `\uE000${String(saved.length)}\uE000`;
  saved.push(value);
  return token;
}

function restore(saved: readonly string[], value: string): string {
  return value.replace(/\uE000(\d+)\uE000/g, (_match, index: string) => saved[Number(index)] ?? "");
}

/** True when the imported Markdown kept the source's words. */
export function textMatches(sourcePlain: string, importedMarkdown: string): boolean {
  return whitespaceNormalize(sourcePlain) === plainText(importedMarkdown);
}
