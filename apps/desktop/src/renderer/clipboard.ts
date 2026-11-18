import type { ClipboardImageSource } from '../shared/clipboard'

/** Write text through the main-process clipboard bridge (navigator.clipboard is denied). */
export async function writeClipboardText(text: string): Promise<void> {
  const api = typeof window !== 'undefined' ? window.maru?.clipboard : undefined
  if (!api) throw new Error('Clipboard is unavailable.')
  await api.writeText(text)
}

/** Read text through the main-process clipboard bridge. */
export async function readClipboardText(): Promise<string> {
  const api = typeof window !== 'undefined' ? window.maru?.clipboard : undefined
  if (!api) throw new Error('Clipboard is unavailable.')
  return api.readText()
}

/** Put an image bitmap on the clipboard through main (a local path / Gateway ref, or bytes). */
export async function writeClipboardImage(source: ClipboardImageSource): Promise<void> {
  const api = typeof window !== 'undefined' ? window.maru?.clipboard : undefined
  if (!api?.writeImage) throw new Error('Clipboard is unavailable.')
  await api.writeImage(source)
}
