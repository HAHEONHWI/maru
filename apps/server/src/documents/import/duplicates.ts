export function contentKey(title: string, canonicalBody: string, propsJson: string): string {
  return `${title}\n${canonicalBody}\n${propsJson}`;
}
