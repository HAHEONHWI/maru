import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { EditorView } from '@codemirror/view'
import type * as Y from 'yjs'
import { linkTargetsFrom } from '../../shared/document-links'
import {
  documentRawTitle,
  listDocuments,
  publishDocumentTitle,
  useDocumentsRevision,
  useDocumentsSnapshot,
} from './catalog'
import { titleFieldText } from './titleField'
import { useYText } from './useYText'
import { getDocumentsApi } from './client'
import { releaseDocument, retainDocument, type DocumentHandle } from './documents'
import { mountDocumentEditor } from './editorView'
import { DocumentBacklinks } from './links/backlinks'
import { setDocumentLinkTargets } from './links/draw'
import { hydratePendingImages } from './links/pendingPreview'
import { RowProperties } from './collections/cells'
import { parseSchema } from './collections/model'
import { propertyKey, propertyText, schemaFields } from './properties'
import { DocumentStatus } from './status/DocumentStatus'
import { exportOpenPage, isSaveChord } from './page/pageExport'
import { useT } from '../i18n'
import './page/pageFont'
import './artifacts.css'
import './page/page.css'

export function DocumentEditor({ documentId }: { documentId: string }) {
  const t = useT()
  const api = getDocumentsApi()
  const [handle, setHandle] = useState<DocumentHandle | null>(null)

  const pageRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    void retainDocument(documentId, api).then((next) => {
      if (cancelled) return
      setHandle(next)
    })
    return () => {
      cancelled = true
      setHandle(null)
      releaseDocument(documentId)
    }
  }, [api, documentId])

  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveChord(event)) return
      event.preventDefault()
      void exportOpenPage(documentId, 'save')
    }
    page.addEventListener('keydown', onKeyDown)
    return () => page.removeEventListener('keydown', onKeyDown)
  }, [documentId, handle])

  if (!handle) return <p className="documents-empty">{t('artifacts.editor.opening')}</p>
  return (
    <div className="documents-editor documents-page" ref={pageRef}>
      <div className="documents-page-column">
        <DocumentStatus documentId={documentId} />
        <TitleField documentId={documentId} doc={handle.doc} />
        <PropertiesHeader documentId={documentId} doc={handle.doc} />
        <DocumentBody documentId={documentId} doc={handle.doc} undo={handle.undo} />
      </div>
    </div>
  )
}

function propsSnapshot(map: Y.Map<unknown>): string {
  return JSON.stringify([...map.keys()].sort().map((key) => [key, map.get(key)]))
}

function TitleField({ documentId, doc }: { documentId: string; doc: Y.Doc }) {
  const t = useT()
  const title = doc.getText('title')
  const value = useYText(title)

  useEffect(() => {
    publishDocumentTitle(documentId, value)
  }, [documentId, value])

  return (
    <input
      className="documents-title"
      aria-label={t('artifacts.editor.title')}
      value={value}
      placeholder={t('artifacts.untitled')}
      onChange={(event) => {
        const next = titleFieldText(event.target.value)
        const current = title.toString()
        if (next === current) return
        doc.transact(() => {
          title.delete(0, current.length)
          title.insert(0, next)
        })
      }}
    />
  )
}

function PropertiesHeader({ documentId, doc }: { documentId: string; doc: Y.Doc }) {
  const snapshot = useDocumentsSnapshot()
  const record = snapshot.documents.find((document) => document.id === documentId) ?? null
  const parent = record?.parent
    ? (snapshot.documents.find((document) => document.id === record.parent) ?? null)
    : null
  const fields = schemaFields(parent)
  const map = doc.getMap('props')
  const version = useSyncExternalStore(
    (listener) => {
      map.observe(listener)
      return () => map.unobserve(listener)
    },
    () => propsSnapshot(map),
    () => propsSnapshot(map),
  )

  if (record && record.kind !== 'page') return null

  if (fields) {
    return (
      <div data-props={version}>
        <RowProperties
          doc={doc}
          properties={parseSchema(parent?.schema)}
          updated={record?.updated ?? ''}
        />
      </div>
    )
  }

  return (
    <div className="documents-properties" data-props={version}>
      {[...map.keys()].map((key) => (
        <label key={key} className="documents-property">
          <span>{key}</span>
          <input
            aria-label={key}
            value={propertyText(map.get(key))}
            onChange={(event) => {
              doc.transact(() => map.set(key, event.target.value))
            }}
          />
        </label>
      ))}
      <AddProperty
        onAdd={(name) => {
          const key = propertyKey(name)
          doc.transact(() => {
            if (!map.has(key)) map.set(key, '')
          })
        }}
      />
    </div>
  )
}

function AddProperty({ onAdd }: { onAdd: (name: string) => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!open) {
    return (
      <button type="button" className="documents-add-property" onClick={() => setOpen(true)}>
        {t('artifacts.editor.addProperty')}
      </button>
    )
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '') return
    onAdd(name)
    setName('')
    setOpen(false)
  }
  return (
    <form className="documents-add-property" onSubmit={submit}>
      <input
        aria-label={t('artifacts.editor.propertyName')}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">{t('common.add')}</button>
    </form>
  )
}

function DocumentBody({
  documentId,
  doc,
  undo,
}: { documentId: string } & Pick<DocumentHandle, 'doc' | 'undo'>) {
  const parent = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const revision = useDocumentsRevision()
  useEffect(() => {
    const node = parent.current
    if (!node) return
    const view = mountDocumentEditor(node, doc, undo)
    viewRef.current = view
    void hydratePendingImages(view, (id) => getDocumentsApi().readPendingMedia(id))
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [doc, undo])
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    setDocumentLinkTargets(view, linkTargetsFrom(listDocuments(), documentRawTitle))
  }, [documentId, revision])
  return (
    <>
      <div className="documents-body" ref={parent} />
      <DocumentBacklinks documentId={documentId} />
    </>
  )
}
