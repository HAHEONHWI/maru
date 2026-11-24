import { EditorView } from '@codemirror/view'
import { setDocumentAlert } from '../commands'
import { getDocumentsApi } from '../client'
import { refreshDocumentPreview, rememberMediaPreview } from './pendingPreview'

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|svg|avif)$/i

/** Paste and drop of files become media links. Markdown stays an attachment. */
export function documentPaste() {
  return EditorView.domEventHandlers({
    paste(event, view) {
      return takeFiles(event.clipboardData, view)
    },
    drop(event, view) {
      return takeFiles(event.dataTransfer, view)
    },
  })
}

function takeFiles(transfer: DataTransfer | null, view: EditorView): boolean {
  if (!transfer || transfer.files.length === 0) return false
  const files = [...transfer.files]
  void insertDroppedFiles(view, files)
  return true
}

/** Stages each file and inserts its link. The cursor stays off the image line. */
export async function insertDroppedFiles(view: EditorView, files: readonly File[]): Promise<void> {
  const chunks: string[] = []
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let id: string
    try {
      id = await getDocumentsApi().stageMedia(file.name, file.type, bytes)
    } catch (error) {
      setDocumentAlert(
        error instanceof Error && error.message ? error.message : 'A file is at most 100 MB.',
      )
      continue
    }
    const label = safeName(file.name)
    if (isImage(file)) rememberMediaPreview(id, bytes, file.type || 'application/octet-stream')
    const marker = isImage(file) ? '!' : ''
    chunks.push(`${marker}[${label}](maru://media/${id})`)
  }
  if (chunks.length === 0) return
  const insert = `${chunks.join('\n')}\n\n`
  const from = view.state.selection.main.head
  const to = view.state.selection.main.to
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
  })
  refreshDocumentPreview(view)
}

function safeName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? ''
  const safe = base.replace(/[[\]\r\n]/g, '').trim()
  return safe.length > 0 ? safe : 'file'
}

function isImage(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_NAME.test(file.name)
}
