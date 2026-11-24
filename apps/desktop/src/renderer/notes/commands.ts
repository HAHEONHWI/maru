import { useSyncExternalStore } from 'react'
import { nextPosition } from '../../shared/note-tree'
import { createPane, findPaneByRef, listPanes } from '../workspace/splitTree'
import {
  focusPane,
  getWorkspaceState,
  openPaneAsTab,
  whenWorkspaceHydrated,
} from '../workspace/workspaceStore'
import { listNotes } from './catalog'
import { getNotesApi } from './client'

export const NOTE_DRAG = 'application/x-maru-note'

let alertMessage: string | null = null
const alertListeners = new Set<() => void>()

function emitAlert(): void {
  for (const listener of alertListeners) listener()
}

export function noteAlert(): string | null {
  return alertMessage
}

export function setNoteAlert(message: string | null): void {
  if (alertMessage === message) return
  alertMessage = message
  emitAlert()
}

export function useNoteAlert(): string | null {
  return useSyncExternalStore(
    (listener) => {
      alertListeners.add(listener)
      return () => alertListeners.delete(listener)
    },
    noteAlert,
    noteAlert,
  )
}

export function newNoteId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `note-${hex}`
}

export function openNoteTab(id: string, duplicate = false): string {
  if (!duplicate) {
    const existing = findPaneByRef(getWorkspaceState().tree, id, 'note')
    if (existing) {
      focusPane(existing.id)
      return existing.id
    }
  }
  return openPaneAsTab(createPane('note', id))
}

export function openNotesHome(): string {
  const existing = listPanes(getWorkspaceState().tree).find((pane) => pane.kind === 'notes')
  if (existing) {
    focusPane(existing.id)
    return existing.id
  }
  return openPaneAsTab(createPane('notes', null))
}

export async function openNotesHomeWhenReady(): Promise<string> {
  await whenWorkspaceHydrated()
  return openNotesHome()
}

export async function openNoteWhenReady(id: string): Promise<string> {
  await whenWorkspaceHydrated()
  return openNoteTab(id)
}

export async function createAndOpenNote(): Promise<void> {
  const id = newNoteId()
  const result = await getNotesApi().create({
    id,
    kind: 'page',
    parent: null,
    position: nextPosition(listNotes(), null),
    key: crypto.randomUUID(),
    title: '',
  })
  if (!result.ok) {
    setNoteAlert(result.message)
    openNotesHome()
    return
  }
  setNoteAlert(null)
  openNoteTab(id)
}

export async function placeNote(id: string, parent: string | null): Promise<void> {
  const result = await getNotesApi().move({
    id,
    parent,
    position: nextPosition(
      listNotes().filter((note) => note.id !== id),
      parent,
    ),
    key: crypto.randomUUID(),
  })
  setNoteAlert(result.ok ? null : result.message)
}

export async function trashNote(id: string): Promise<void> {
  const result = await getNotesApi().trash({ id, key: crypto.randomUUID() })
  setNoteAlert(result.ok ? null : result.message)
}

export async function restoreNote(id: string): Promise<void> {
  const result = await getNotesApi().restore({ id, key: crypto.randomUUID() })
  setNoteAlert(result.ok ? null : result.message)
}

export function searchNotes(): void {
  openNotesHome()
  const focus = () => document.querySelector<HTMLElement>('.notes-search')?.focus()
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus)
  else focus()
}
