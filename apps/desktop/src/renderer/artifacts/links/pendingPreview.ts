import { StateEffect } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

const urls = new Map<string, string>()

/** Asks the image preview to draw again after a local media URL arrives. */
export const previewRefresh = StateEffect.define<null>()

export function mediaPreviewUrl(id: string): string | null {
  return urls.get(id) ?? null
}

/** Shows pasted bytes before the server has the same media id. */
export function rememberMediaPreview(id: string, bytes: Uint8Array, type: string): void {
  const previous = urls.get(id)
  if (previous) URL.revokeObjectURL(previous)
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  urls.set(id, URL.createObjectURL(new Blob([copy], { type: type || 'application/octet-stream' })))
}

export function refreshDocumentPreview(view: {
  dispatch(spec: { effects: ReturnType<typeof previewRefresh.of> }): void
}): void {
  view.dispatch({ effects: previewRefresh.of(null) })
}

export async function hydratePendingImages(
  view: EditorView,
  read: (id: string) => Promise<{ bytes: Uint8Array; type: string } | null>,
): Promise<void> {
  const ids = new Set<string>()
  for (const match of view.state.doc.toString().matchAll(/maru:\/\/media\/([0-9a-f]{64})/g)) {
    const id = match[1]
    if (id) ids.add(id)
  }
  let changed = false
  for (const id of ids) {
    if (urls.has(id)) continue
    const file = await read(id)
    if (!file || file.bytes.byteLength === 0) continue
    rememberMediaPreview(id, file.bytes, file.type)
    changed = true
  }
  if (changed && view.dom.isConnected) refreshDocumentPreview(view)
}
