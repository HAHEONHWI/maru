import { useSyncExternalStore } from 'react'
import type { NoteRecord } from '@chaeyn/maru-protocol'
import type { NotesApi, NotesSnapshot } from '../../shared/notes'
import { firstLine } from '../../shared/note-tree'

const EMPTY: NotesSnapshot = {
  dataId: null,
  offline: true,
  eventSeq: 0,
  backup: { at: null, notesSeq: 0 },
  notes: [],
  saves: [],
}

let snapshot: NotesSnapshot = EMPTY
let revision = 0
const liveTitles = new Map<string, string>()
const listeners = new Set<() => void>()
let stopIndex: (() => void) | null = null

function emit(): void {
  revision += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function clearLiveTitles(): void {
  if (liveTitles.size === 0) return
  liveTitles.clear()
  emit()
}

export function publishNoteTitle(id: string, value: string): void {
  const title = firstLine(value)
  if (liveTitles.get(id) === title) return
  liveTitles.set(id, title)
  emit()
}

export function noteTabTitle(id: string | null): string {
  if (!id) return 'Untitled'
  const live = liveTitles.get(id)
  if (live !== undefined && live.trim() !== '') return live
  const row = snapshot.notes.find((note) => note.id === id)
  if (row && row.title.trim() !== '') return row.title
  return 'Untitled'
}

export function listNotes(): readonly NoteRecord[] {
  return snapshot.notes
}

export function listPaletteNotes(): { id: string; title: string }[] {
  return snapshot.notes
    .filter((note) => note.trashedAt === null)
    .map((note) => ({ id: note.id, title: noteTabTitle(note.id) }))
}

export function useNotesSnapshot(): NotesSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  )
}

export function useNotesRevision(): number {
  return useSyncExternalStore(
    subscribe,
    () => revision,
    () => revision,
  )
}

export function useNotePaneTitle(pane: { kind: string; ref: string | null }): string {
  useNotesRevision()
  if (pane.kind === 'notes') return 'Notes'
  if (pane.kind === 'note') return noteTabTitle(pane.ref)
  return 'Note'
}

export function startCatalog(api: NotesApi): () => void {
  stopIndex?.()
  const onIndex = (next: NotesSnapshot) => {
    snapshot = next
    emit()
  }
  stopIndex = api.onIndex(onIndex)
  void api.index().then(onIndex, () => undefined)
  return () => {
    stopIndex?.()
    stopIndex = null
  }
}

export function resetCatalog(): void {
  stopIndex?.()
  stopIndex = null
  snapshot = EMPTY
  liveTitles.clear()
  emit()
}
