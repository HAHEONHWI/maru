import type { PaneNode } from '../workspace/splitTree'
import { NoteEditor } from './NoteEditor'
import { NotesHome } from './NotesHome'
import './notes.css'

export function NotePaneContent({ pane }: { pane: PaneNode }) {
  if (pane.kind === 'notes') return <NotesHome />
  if (pane.kind === 'note' && pane.ref) return <NoteEditor noteId={pane.ref} />
  return <p className="notes-empty">This note is missing.</p>
}
