import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import * as Y from 'yjs'
import { yCollab } from 'y-codemirror.next'
import { noteEditorExtensions } from './extensions'

export function mountNoteEditor(parent: HTMLElement, doc: Y.Doc, undo: Y.UndoManager): EditorView {
  const text = doc.getText('body')
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text.toString(),
      extensions: [...noteEditorExtensions(), yCollab(text, null, { undoManager: undo })],
    }),
  })
}
