import { startCatalog } from './catalog'
import { getNotesApi, getNotesMemory, notesAreFake } from './client'
import { openNoteWhenReady, openNotesHomeWhenReady } from './commands'
import type { SeedNote } from './memory'

type NotesAuditHook = {
  reset(): void
  seed(notes: SeedNote[]): void
  openHome(): Promise<string>
  openNote(id: string): Promise<string>
}

declare global {
  interface Window {
    __maruNotes?: NotesAuditHook
  }
}

let started = false

export function bootNotes(): void {
  if (started || typeof window === 'undefined') return
  started = true
  startCatalog(getNotesApi())
  if (!notesAreFake()) return
  const memory = getNotesMemory()
  window.__maruNotes = {
    reset() {
      memory.reset()
    },
    seed(notes) {
      memory.seed(notes)
    },
    openHome() {
      return openNotesHomeWhenReady()
    },
    openNote(id) {
      return openNoteWhenReady(id)
    },
  }
}
