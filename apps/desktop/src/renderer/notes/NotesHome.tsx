import { useState, type DragEvent, type MouseEvent } from 'react'
import type { NoteRecord } from '@chaeyn/maru-protocol'
import { Icon } from '../assistant/icons'
import {
  inboxNote,
  noteTree,
  recentNotes,
  trashedNotes,
  type NoteTreeNode,
} from '../../shared/note-tree'
import { useNotesSnapshot } from './catalog'
import { NOTE_DRAG, openNoteTab, placeNote, restoreNote, trashNote, useNoteAlert } from './commands'
import './notes.css'

export function NotesHome() {
  const snapshot = useNotesSnapshot()
  const alert = useNoteAlert()
  const [query, setQuery] = useState('')
  const notes = snapshot.notes
  const needle = query.trim().toLowerCase()
  const matches = needle
    ? notes.filter((note) => note.trashedAt === null && note.title.toLowerCase().includes(needle))
    : null
  const tree = noteTree(notes)
  const inbox = inboxNote(notes)
  const inboxChildren = inbox ? (findNode(tree, inbox.id)?.children ?? []) : []
  const live = notes.some((note) => note.trashedAt === null)

  return (
    <div className="notes-home">
      <input
        className="notes-search"
        aria-label="Filter notes"
        placeholder="Filter notes"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {alert ? (
        <p className="notes-alert" role="alert">
          {alert}
        </p>
      ) : null}
      {!live && !needle ? <p className="notes-empty">No notes yet.</p> : null}
      {matches ? (
        <section className="notes-section" aria-label="Matches">
          <h2>Matches</h2>
          {matches.length === 0 ? <p className="notes-empty">No notes match.</p> : null}
          <ul className="notes-list">
            {matches.map((note) => (
              <li key={note.id}>
                <NoteRow note={note} depth={0} />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          <section className="notes-section notes-recent" aria-label="Recent">
            <h2>Recent</h2>
            {recentNotes(notes).length === 0 ? (
              <p className="notes-empty">Nothing recent.</p>
            ) : null}
            <ul className="notes-list">
              {recentNotes(notes).map((note) => (
                <li key={note.id}>
                  <button
                    type="button"
                    className="notes-open"
                    onClick={(event) => openFromClick(event, note.id)}
                  >
                    {labelOf(note)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="notes-section notes-inbox" aria-label="Inbox">
            <h2>Inbox</h2>
            {inboxChildren.length === 0 ? <p className="notes-empty">Inbox is empty.</p> : null}
            <ul className="notes-list">
              {inboxChildren.map((node) => (
                <li key={node.note.id}>
                  <NoteRow note={node.note} depth={0} />
                </li>
              ))}
            </ul>
          </section>
          <section
            className="notes-section"
            aria-label="Notes"
            onDragOver={allowNoteDrop}
            onDrop={(event) => dropOnto(event, null)}
          >
            <h2>Notes</h2>
            {tree.length === 0 && live ? <p className="notes-empty">No notes yet.</p> : null}
            <TreeRows nodes={tree} depth={0} />
          </section>
        </>
      )}
      <section
        className="notes-section notes-trash"
        aria-label="Trash"
        onDragOver={allowNoteDrop}
        onDrop={(event) => {
          const id = droppedId(event)
          if (!id) return
          event.preventDefault()
          void trashNote(id)
        }}
      >
        <h2>Trash</h2>
        {trashedNotes(notes).length === 0 ? <p className="notes-empty">Trash is empty.</p> : null}
        <ul className="notes-list">
          {trashedNotes(notes).map((note) => (
            <li key={note.id} className="notes-row">
              <span className="notes-row-title">{labelOf(note)}</span>
              <button
                type="button"
                className="notes-restore"
                onClick={() => void restoreNote(note.id)}
              >
                Restore
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function TreeRows({ nodes, depth }: { nodes: readonly NoteTreeNode[]; depth: number }) {
  if (nodes.length === 0) return null
  return (
    <ul className={depth === 0 ? 'notes-tree' : 'notes-list'}>
      {nodes.map((node) => (
        <li key={node.note.id}>
          <NoteRow note={node.note} depth={depth} />
          <TreeRows nodes={node.children} depth={depth + 1} />
        </li>
      ))}
    </ul>
  )
}

function NoteRow({ note, depth }: { note: NoteRecord; depth: number }) {
  return (
    <div
      className="notes-row"
      style={{ paddingLeft: depth * 12 }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(NOTE_DRAG, note.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={allowNoteDrop}
      onDrop={(event) => {
        const id = droppedId(event)
        if (!id) return
        event.preventDefault()
        event.stopPropagation()
        void placeNote(id, note.id)
      }}
    >
      <button
        type="button"
        className="notes-open"
        onClick={(event) => openFromClick(event, note.id)}
      >
        {labelOf(note)}
      </button>
      <button
        type="button"
        className="notes-icon-button"
        aria-label={`Move ${labelOf(note)} to trash`}
        onClick={() => void trashNote(note.id)}
      >
        <Icon name="trash" size={14} />
      </button>
    </div>
  )
}

function openFromClick(event: MouseEvent, id: string): void {
  openNoteTab(id, event.metaKey || event.ctrlKey)
}

function labelOf(note: NoteRecord): string {
  return note.title.trim() || 'Untitled'
}

function hasNoteDrag(transfer: DataTransfer): boolean {
  for (const type of transfer.types) {
    if (type === NOTE_DRAG) return true
  }
  return false
}

function dropOnto(event: DragEvent, parent: string | null): void {
  const id = droppedId(event)
  if (!id) return
  event.preventDefault()
  void placeNote(id, parent)
}

function allowNoteDrop(event: DragEvent): void {
  if (!hasNoteDrag(event.dataTransfer)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
}

function droppedId(event: DragEvent): string {
  const id = event.dataTransfer.getData(NOTE_DRAG)
  return id
}

function findNode(nodes: readonly NoteTreeNode[], id: string): NoteTreeNode | null {
  for (const node of nodes) {
    if (node.note.id === id) return node
    const child = findNode(node.children, id)
    if (child) return child
  }
  return null
}
