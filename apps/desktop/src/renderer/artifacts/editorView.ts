import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import * as Y from 'yjs'
import { yCollab } from 'y-codemirror.next'
import { documentEditorExtensions } from './extensions'
import { documentLinks } from './links/draw'
import { documentPaste } from './links/paste'
import { documentPreview } from './preview/preview'

let active: EditorView | null = null

export function mountDocumentEditor(
  parent: HTMLElement,
  doc: Y.Doc,
  undo: Y.UndoManager,
): EditorView {
  const text = doc.getText('body')
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text.toString(),
      extensions: [
        ...documentEditorExtensions(),
        documentPreview(),
        documentLinks(),
        documentPaste(),
        yCollab(text, null, { undoManager: undo }),
      ],
    }),
  })
  active = view
  const destroy = view.destroy.bind(view)
  view.destroy = () => {
    if (active === view) active = null
    destroy()
  }
  return view
}

/** Types into the open document the way a person would, so `[[` completion opens. */
export function insertActiveDocumentText(text: string): void {
  const view = active
  if (!view) return
  view.focus()
  const head = view.state.selection.main.head
  view.dispatch({
    changes: { from: head, to: head, insert: text },
    selection: { anchor: head + text.length },
    userEvent: 'input.type',
  })
}
