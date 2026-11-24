import type { NotesApi } from '../../shared/notes'
import { notesMemory, type NotesMemory } from './memory'

let override: NotesApi | null = null

export function setNotesApi(api: NotesApi | null): void {
  override = api
}

export function notesAreFake(): boolean {
  if (typeof window === 'undefined') return false
  return new URLSearchParams(window.location.search).get('fake') === '1'
}

export function getNotesApi(): NotesApi {
  if (override) return override
  if (typeof window === 'undefined' || notesAreFake() || !window.maru?.notes) return notesMemory
  return window.maru.notes
}

export function getNotesMemory(): NotesMemory {
  return notesMemory
}
