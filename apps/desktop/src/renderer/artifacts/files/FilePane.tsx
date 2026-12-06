import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import {
  filePreviewMaxBytes,
  filePreviewOf,
  type FilePreview,
  type FilePreviewTarget,
} from '../../../shared/file-preview'
import { fileKindIcon, fileKindOf } from '../../assistant/attachmentModel'
import { formatBytes } from '../../assistant/format'
import { Icon } from '../../assistant/icons'
import { showToast } from '../../assistant/toasts'
import { IconButton } from '../../assistant/ui'
import { writeClipboardText } from '../../clipboard'
import { useT, type MessageKey } from '../../i18n'
import { delimiterOf, parseTable } from './csv'
import { openInDefaultApp, readFileBytes, saveFileAs } from './fileClient'
import { TextView } from './TextView'
import './files.css'

const PdfView = lazy(() => import('./PdfView').then((module) => ({ default: module.PdfView })))

type Loaded =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly bytes: Uint8Array }
  | { readonly state: 'failed'; readonly message: string }

const KIND_LABEL: Record<FilePreview['kind'], MessageKey> = {
  pdf: 'artifacts.file.kind.pdf',
  text: 'artifacts.file.kind.text',
  csv: 'artifacts.file.kind.csv',
  json: 'artifacts.file.kind.json',
  none: 'artifacts.file.kind.none',
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

function prettyJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return null
  }
}

function useFileBytes(target: FilePreviewTarget, preview: FilePreview): Loaded {
  const [loaded, setLoaded] = useState<{ key: string; value: Loaded } | null>(null)
  const key = `${target.mediaId}|${preview.kind}`
  useEffect(() => {
    if (preview.kind === 'none') return
    let cancelled = false
    void readFileBytes(target.mediaId, filePreviewMaxBytes(preview.kind)).then((result) => {
      if (cancelled) return
      setLoaded({
        key,
        value: result.ok
          ? { state: 'ready', bytes: result.bytes }
          : { state: 'failed', message: result.error },
      })
    })
    return () => {
      cancelled = true
    }
  }, [key, target.mediaId, preview.kind])
  return loaded?.key === key ? loaded.value : { state: 'loading' }
}

function FileCard({ target, message }: { target: FilePreviewTarget; message: string }) {
  const t = useT()
  return (
    <div className="file-card-wrap">
      <div className="file-card">
        <span className="file-card-icon" aria-hidden>
          <Icon name={fileKindIcon(fileKindOf(target))} size={28} />
        </span>
        <span className="file-card-name">{target.name}</span>
        <span className="file-card-meta">
          {[target.mimeType || null, target.size > 0 ? formatBytes(target.size) : null]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <p className="file-card-note">{message}</p>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          onClick={() => openInDefaultApp(target.mediaId, target.name)}
        >
          {t('artifacts.file.openDefault')}
        </button>
      </div>
    </div>
  )
}

function TableView({ text, target }: { text: string; target: FilePreviewTarget }) {
  const t = useT()
  const table = useMemo(
    () => parseTable(text, delimiterOf(target.name, target.mimeType, text)),
    [text, target.name, target.mimeType],
  )
  const [head, ...body] = table.rows
  const width = Math.max(0, ...table.rows.map((row) => row.length))
  const cells = (row: readonly string[]) => Array.from({ length: width }, (_, i) => row[i] ?? '')
  return (
    <div className="file-table-wrap">
      <table className="file-table">
        {head && (
          <thead>
            <tr>
              {cells(head).map((cell, index) => (
                <th key={index} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {cells(row).map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="file-table-note">
        {table.total > table.rows.length
          ? t('artifacts.file.rowsShown', { shown: body.length, total: table.total - 1 })
          : t('artifacts.file.rows', { count: Math.max(0, table.total - 1) })}
      </p>
    </div>
  )
}

function FileBody({
  target,
  preview,
  loaded,
}: {
  target: FilePreviewTarget
  preview: FilePreview
  loaded: Loaded
}) {
  const t = useT()
  const [pdfFailure, setPdfFailure] = useState<{ bytes: Uint8Array; message: string } | null>(null)
  const readyBytes = loaded.state === 'ready' ? loaded.bytes : null
  const pdfError = useCallback(
    (reason: 'password' | 'failed', message: string) => {
      if (!readyBytes) return
      setPdfFailure({
        bytes: readyBytes,
        message: reason === 'password' ? t('artifacts.file.password') : message,
      })
    },
    [readyBytes, t],
  )
  const text = useMemo(
    () => (readyBytes && preview.kind !== 'pdf' ? decodeText(readyBytes) : ''),
    [readyBytes, preview.kind],
  )

  if (preview.kind === 'none') {
    return (
      <FileCard
        target={target}
        message={
          preview.reason === 'too-large'
            ? t('artifacts.file.tooLarge')
            : t('artifacts.file.noPreview')
        }
      />
    )
  }
  if (loaded.state === 'loading') {
    return (
      <p className="file-status" role="status">
        {t('artifacts.file.loading', { name: target.name })}
      </p>
    )
  }
  if (loaded.state === 'failed') {
    return (
      <FileCard target={target} message={t('artifacts.file.failed', { reason: loaded.message })} />
    )
  }
  if (preview.kind === 'pdf') {
    if (pdfFailure && pdfFailure.bytes === loaded.bytes) {
      return (
        <FileCard
          target={target}
          message={t('artifacts.file.failed', { reason: pdfFailure.message })}
        />
      )
    }
    return (
      <Suspense
        fallback={
          <p className="file-status" role="status">
            {t('artifacts.file.loading', { name: target.name })}
          </p>
        }
      >
        <PdfView bytes={loaded.bytes} onError={pdfError} />
      </Suspense>
    )
  }
  if (preview.kind === 'csv') return <TableView text={text} target={target} />
  if (preview.kind === 'json') return <JsonView text={text} name={target.name} />
  return <TextView text={text} name={target.name} />
}

function JsonView({ text, name }: { text: string; name: string }) {
  const t = useT()
  const pretty = useMemo(() => prettyJson(text), [text])
  return (
    <div className="file-json">
      {pretty === null && <p className="file-json-note">{t('artifacts.file.jsonInvalid')}</p>}
      <TextView text={pretty ?? text} name={pretty === null ? 'file.txt' : name} />
    </div>
  )
}

export function FilePane({ target }: { target: FilePreviewTarget }) {
  const t = useT()
  const preview = useMemo(() => filePreviewOf(target), [target])
  const loaded = useFileBytes(target, preview)
  const copyable = preview.kind !== 'none' && preview.kind !== 'pdf' && loaded.state === 'ready'

  return (
    <div className="file-pane" data-preview={preview.kind}>
      <div className="file-pane-bar" role="toolbar" aria-label={t('artifacts.file.toolbar')}>
        <span className="file-pane-icon" aria-hidden>
          <Icon name={fileKindIcon(fileKindOf(target))} size={14} />
        </span>
        <span className="file-pane-name" title={target.name}>
          {target.name}
        </span>
        <span className="file-pane-meta">
          {[t(KIND_LABEL[preview.kind]), target.size > 0 ? formatBytes(target.size) : null]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span className="file-pane-actions">
          {copyable && (
            <IconButton
              label={t('artifacts.file.copyText')}
              icon="copy"
              iconSize={14}
              className="icon-button file-bar-button"
              onClick={() => {
                const text = decodeText(loaded.bytes)
                void writeClipboardText(
                  preview.kind === 'json' ? (prettyJson(text) ?? text) : text,
                ).then(
                  () => showToast(t('common.copied')),
                  () => undefined,
                )
              }}
            />
          )}
          <IconButton
            label={t('artifacts.file.saveAs')}
            icon="download"
            iconSize={14}
            className="icon-button file-bar-button"
            onClick={() => void saveFileAs(target.mediaId, target.name)}
          />
          <IconButton
            label={t('artifacts.file.openDefault')}
            icon="file"
            iconSize={14}
            className="icon-button file-bar-button"
            onClick={() => openInDefaultApp(target.mediaId, target.name)}
          />
        </span>
      </div>
      <div className="file-pane-body">
        <FileBody target={target} preview={preview} loaded={loaded} />
      </div>
    </div>
  )
}
