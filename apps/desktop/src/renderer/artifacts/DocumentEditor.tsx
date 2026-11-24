import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type * as Y from 'yjs'
import { publishDocumentTitle, useDocumentsSnapshot } from './catalog'
import { titleFieldText } from './titleField'
import { getDocumentsApi } from './client'
import { releaseDocument, retainDocument, type DocumentHandle } from './documents'
import { mountDocumentEditor } from './editorView'
import { propertyKey, propertyText, schemaFields } from './properties'
import { DocumentStatus } from './status/DocumentStatus'
import './artifacts.css'

export function DocumentEditor({ documentId }: { documentId: string }) {
  const api = getDocumentsApi()
  const [handle, setHandle] = useState<DocumentHandle | null>(null)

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

  if (!handle) return <p className="documents-empty">Opening document…</p>
  return (
    <div className="documents-editor">
      <DocumentStatus documentId={documentId} />
      <TitleField documentId={documentId} doc={handle.doc} />
      <PropertiesHeader documentId={documentId} doc={handle.doc} />
      <DocumentBody doc={handle.doc} undo={handle.undo} />
    </div>
  )
}

function propsSnapshot(map: Y.Map<unknown>): string {
  return JSON.stringify([...map.keys()].sort().map((key) => [key, map.get(key)]))
}

function useYText(text: Y.Text): string {
  return useSyncExternalStore(
    (listener) => {
      text.observe(listener)
      return () => text.unobserve(listener)
    },
    () => text.toString(),
    () => text.toString(),
  )
}

function TitleField({ documentId, doc }: { documentId: string; doc: Y.Doc }) {
  const title = doc.getText('title')
  const value = useYText(title)

  useEffect(() => {
    publishDocumentTitle(documentId, value)
  }, [documentId, value])

  return (
    <input
      className="documents-title"
      aria-label="Title"
      value={value}
      placeholder="Untitled"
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
      <div className="documents-properties" data-props={version}>
        {fields.map((field) => (
          <label key={field.key} className="documents-property">
            <span>{field.label}</span>
            <input
              aria-label={field.label}
              value={propertyText(map.get(field.key))}
              onChange={(event) => {
                doc.transact(() => map.set(field.key, event.target.value))
              }}
            />
          </label>
        ))}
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
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  if (!open) {
    return (
      <button type="button" className="documents-add-property" onClick={() => setOpen(true)}>
        Add property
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
        aria-label="Property name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">Add</button>
    </form>
  )
}

function DocumentBody({ doc, undo }: DocumentHandle) {
  const parent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = parent.current
    if (!node) return
    const view = mountDocumentEditor(node, doc, undo)
    return () => view.destroy()
  }, [doc, undo])
  return <div className="documents-body" ref={parent} />
}
