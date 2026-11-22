export const CLIPBOARD_CHANNELS = {
  writeText: 'clipboard:write-text',
  readText: 'clipboard:read-text',
  writeImage: 'clipboard:write-image',
} as const

export const CLIPBOARD_MAX_CHARS = 1024 * 1024

export const CLIPBOARD_MAX_IMAGE_BYTES = 40 * 1024 * 1024

export type ClipboardImageSource = { path: string } | { bytes: Uint8Array }

export interface ClipboardApi {
  writeText(text: string): Promise<void>
  readText(): Promise<string>
  writeImage(source: ClipboardImageSource): Promise<void>
}
