/** The title column is the first line of the title text. The Y.Text is left as it is. */
/** The title column is the first line. The Y.Text itself stays unchanged. */
export function deriveTitle(title: string): string {
  const split = /[\r\n]/.exec(title);
  if (split === null) return title;
  return title.slice(0, split.index);
}
