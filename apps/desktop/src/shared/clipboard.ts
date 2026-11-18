/** App-wide text clipboard via main (deny-all permission handler blocks navigator.clipboard). */

export const CLIPBOARD_CHANNELS = {
  writeText: 'clipboard:write-text',
  readText: 'clipboard:read-text',
} as const

/** Max characters for a single writeText call (matches runs copy). */
export const CLIPBOARD_MAX_CHARS = 1024 * 1024

export interface ClipboardApi {
  writeText(text: string): Promise<void>
  readText(): Promise<string>
}
