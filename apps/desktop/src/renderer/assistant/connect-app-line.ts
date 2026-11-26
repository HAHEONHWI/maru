/** One line of the catalog description, with the line breaks folded away. */
export function cardLine(description: string): string {
  return description.replace(/\s+/g, ' ').trim()
}
