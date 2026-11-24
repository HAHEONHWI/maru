/** Collapse every whitespace run, including newlines, to one space. */
export function whitespaceNormalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Words of a Markdown body (spec 0040 §7.5). Markup and link targets are
 * dropped. The source side is already plain; both sides are normalized.
 */
export function plainText(markdown: string): string {
  let text = markdown.replace(/```[^\n]*\n([\s\S]*?)```/g, (_match, code: string) => code);
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^\s*[-+]\s+/gm, "");
  text = text.replace(/^\s*\d+\.\s+/gm, "");
  text = text.replace(/[*_~]/g, "");
  return whitespaceNormalize(text);
}

/** True when the imported Markdown kept the source's words. */
export function textMatches(sourcePlain: string, importedMarkdown: string): boolean {
  return whitespaceNormalize(sourcePlain) === plainText(importedMarkdown);
}
