import { useState } from 'react'
import { Icon } from '../../assistant/icons'
import type { DocumentsBackup } from '../../../shared/documents'
import { useDocumentsSnapshot } from '../catalog'
import { documentHeader, savePlaceName } from '../status/copy'
import { saveMarkLabel, saveMarkName } from './saveMark'
import './page.css'

const EMPTY_BACKUP: DocumentsBackup = { at: null, documentSeq: 0 }

/** Cloud and Saved, Saving…, or Offline. The longer sentence stays for the description. */
export function DocumentSaveMark({ documentId }: { documentId: string }) {
  const snapshot = useDocumentsSnapshot()
  const save = snapshot.saves.find((row) => row.id === documentId) ?? null
  const [now] = useState(() => Date.now())
  const offline = snapshot.offline || save?.offline === true
  const header = documentHeader({
    place: savePlaceName(
      typeof window === 'undefined' ? 'linux' : (window.maru?.platform ?? 'linux'),
    ),
    pending: save?.pending ?? 0,
    offline,
    level: save?.level ?? 'server',
    backup: snapshot.backup ?? EMPTY_BACKUP,
    now,
  })
  const label = saveMarkLabel({
    offline,
    pending: save?.pending ?? 0,
    level: save?.level ?? 'server',
  })
  const detail = [header.state, ...header.lines].join(' ')
  return (
    <span
      className="document-save-mark"
      role="status"
      data-mark={saveMarkName(label)}
      title={detail}
    >
      <Icon name="cloud" size={14} />
      <span className="document-save-mark-label">{label}</span>
      <span className="document-save-detail" aria-hidden="true" data-ui-audit-ignore>
        {detail}
      </span>
    </span>
  )
}
