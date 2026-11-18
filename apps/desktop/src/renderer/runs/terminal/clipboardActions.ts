/**
 * Terminal clipboard helpers. ghostty-web's `paste()` already wraps bracketed
 * paste when the app enabled mode 2004; we never strip a trailing newline.
 */

export type TerminalSelection = {
  hasSelection(): boolean
  getSelection(): string
}

export type TerminalPasteTarget = {
  paste(data: string): void
}

/** True when Cmd/Ctrl+C should be consumed (selection present). */
export function copyTerminalSelection(
  term: TerminalSelection,
  writeText: (text: string) => Promise<void>,
): boolean {
  if (!term.hasSelection()) return false
  const text = term.getSelection()
  if (!text) return false
  void writeText(text)
  return true
}

/** Paste clipboard text into the PTY via ghostty's bracketed-paste path. */
export function pasteTerminalText(term: TerminalPasteTarget, text: string): void {
  if (!text) return
  term.paste(text)
}

/** Read clipboard text from a paste event, if any. */
export function textFromPasteEvent(event: Pick<ClipboardEvent, 'clipboardData'>): string {
  const data = event.clipboardData
  if (!data) return ''
  return data.getData('text/plain') || data.getData('text') || ''
}
