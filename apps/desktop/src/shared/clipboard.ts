/** App-wide clipboard via main (deny-all permission handler blocks navigator.clipboard). */

export const CLIPBOARD_CHANNELS = {
  writeText: 'clipboard:write-text',
  readText: 'clipboard:read-text',
  writeImage: 'clipboard:write-image',
} as const

/** Max characters for a single writeText call (matches runs copy). */
export const CLIPBOARD_MAX_CHARS = 1024 * 1024

/** Max encoded image bytes for a single writeImage call (matches the thumbnail limit). */
export const CLIPBOARD_MAX_IMAGE_BYTES = 40 * 1024 * 1024

/**
 * What to copy as an image: a local path or Gateway media ref that main reads
 * itself (full-size file, Gateway cache), or encoded image bytes the renderer holds.
 */
export type ClipboardImageSource = { path: string } | { bytes: Uint8Array }

export interface ClipboardApi {
  writeText(text: string): Promise<void>
  readText(): Promise<string>
  /** Puts the image bitmap on the clipboard; rejects when it cannot be decoded. */
  writeImage(source: ClipboardImageSource): Promise<void>
}
