/** Write text through the main-process clipboard bridge (navigator.clipboard is denied). */
export async function writeClipboardText(text: string): Promise<void> {
  const api = typeof window !== 'undefined' ? window.maru?.clipboard : undefined
  if (!api) throw new Error('Clipboard is unavailable.')
  await api.writeText(text)
}
