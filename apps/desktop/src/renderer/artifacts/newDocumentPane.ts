import { nextPosition } from '../../shared/document-tree'
import { fillNewPaneAsDocument } from '../workspace/workspaceStore'
import { listDocuments } from './catalog'
import { getDocumentsApi } from './client'
import { newDocumentId, openDocumentTab, setDocumentAlert } from './commands'
import { t } from '../i18n'

const TITLE_FOCUS_FRAMES = 12

function focusDocumentTitle(paneId: string): void {
  if (typeof document === 'undefined') return
  const attempt = (): boolean => {
    const slot = document.querySelector<HTMLElement>(`[data-pane-id="${CSS.escape(paneId)}"]`)
    const title = slot?.querySelector<HTMLElement>('.documents-title')
    if (!title) return false
    title.focus()
    return true
  }
  if (attempt() || typeof requestAnimationFrame !== 'function') return
  let frames = 0
  const retry = () => {
    if (attempt()) return
    frames += 1
    if (frames >= TITLE_FOCUS_FRAMES) return
    requestAnimationFrame(retry)
  }
  requestAnimationFrame(retry)
}

export async function openNewDocumentInPane(
  paneId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const id = newDocumentId()
  try {
    const result = await getDocumentsApi().create({
      id,
      kind: 'page',
      parent: null,
      position: nextPosition(listDocuments(), null),
      key: crypto.randomUUID(),
      title: '',
    })
    if (!result.ok) {
      setDocumentAlert(result.message)
      return { ok: false, reason: result.message }
    }
  } catch {
    const reason = t('artifacts.createFailed')
    setDocumentAlert(reason)
    return { ok: false, reason }
  }
  setDocumentAlert(null)
  if (!fillNewPaneAsDocument(paneId, id)) openDocumentTab(id)
  focusDocumentTitle(paneId)
  return { ok: true }
}
