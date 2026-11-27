export function cardLine(description: string): string {
  return description.replace(/\s+/g, ' ').trim()
}
