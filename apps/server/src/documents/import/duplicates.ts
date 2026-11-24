/**
 * Duplicate identity (spec 0040 §7.2). The title is exact. The body is
 * whitespace-normalized after internal links are written in one form.
 * Properties are stable JSON.
 */
export function contentKey(title: string, canonicalBody: string, propsJson: string): string {
  return `${title}\n${canonicalBody}\n${propsJson}`;
}
