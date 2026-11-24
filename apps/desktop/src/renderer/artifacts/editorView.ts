import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import * as Y from 'yjs'
import { yCollab } from 'y-codemirror.next'
import { documentEditorExtensions } from './extensions'
import { documentPreview } from './preview/preview'

export function mountDocumentEditor(
  parent: HTMLElement,
  doc: Y.Doc,
  undo: Y.UndoManager,
): EditorView {
  const text = doc.getText('body')
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: text.toString(),
      extensions: [
        ...documentEditorExtensions(),
        documentPreview(),
        yCollab(text, null, { undoManager: undo }),
      ],
    }),
  })
}
