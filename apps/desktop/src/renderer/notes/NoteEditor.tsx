import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type * as Y from 'yjs'
import { publishNoteTitle, useNotesSnapshot } from './catalog'
import { getNotesApi } from './client'
import { releaseNote, retainNote, type NoteHandle } from './documents'
import { mountNoteEditor } from './editorView'
import { propertyKey, propertyText, schemaFields } from './properties'
import './notes.css'

export function NoteEditor({ noteId }: { noteId: string }) {
  const api = getNotesApi()
  const [handle, setHandle] = useState<NoteHandle | null>(null)

  useEffect(() => {
    let cancelled = false
    void retainNote(noteId, api).then((next) => {
      if (cancelled) return
      setHandle(next)
    })
    return () => {
      cancelled = true
      setHandle(null)
      releaseNote(noteId)
    }
  }, [api, noteId])

  if (!handle) return <p className="notes-empty">Opening note…</p>
  return (
    <div className="notes-editor">
      <TitleField noteId={noteId} doc={handle.doc} />
      <PropertiesHeader noteId={noteId} doc={handle.doc} />
      <NoteBody doc={handle.doc} undo={handle.undo} />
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

function TitleField({ noteId, doc }: { noteId: string; doc: Y.Doc }) {
  const title = doc.getText('title')
  const value = useYText(title)

  useEffect(() => {
    publishNoteTitle(noteId, value)
  }, [noteId, value])

  return (
    <input
      className="notes-title"
      aria-label="Title"
      value={value}
      placeholder="Untitled"
      onChange={(event) => {
        const next = event.target.value.replace(/[\r\n]/g, '')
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

function PropertiesHeader({ noteId, doc }: { noteId: string; doc: Y.Doc }) {
  const snapshot = useNotesSnapshot()
  const record = snapshot.notes.find((note) => note.id === noteId) ?? null
  const parent = record?.parent
    ? (snapshot.notes.find((note) => note.id === record.parent) ?? null)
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
      <div className="notes-properties" data-props={version}>
        {fields.map((field) => (
          <label key={field.key} className="notes-property">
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
    <div className="notes-properties" data-props={version}>
      {[...map.keys()].map((key) => (
        <label key={key} className="notes-property">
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
      <button type="button" className="notes-add-property" onClick={() => setOpen(true)}>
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
    <form className="notes-add-property" onSubmit={submit}>
      <input
        aria-label="Property name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">Add</button>
    </form>
  )
}

function NoteBody({ doc, undo }: NoteHandle) {
  const parent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = parent.current
    if (!node) return
    const view = mountNoteEditor(node, doc, undo)
    return () => view.destroy()
  }, [doc, undo])
  return <div className="notes-body" ref={parent} />
}
