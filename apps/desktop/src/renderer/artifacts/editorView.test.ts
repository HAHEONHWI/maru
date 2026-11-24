/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { mountDocumentEditor } from './editorView'

function installCodeMirrorDom(): void {
  const rect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    toJSON() {
      return {}
    },
  }
  Range.prototype.getBoundingClientRect = () => rect as DOMRect
  Range.prototype.getClientRects = () =>
    ({
      item: () => rect,
      length: 1,
      [Symbol.iterator]: function* () {
        yield rect
      },
    }) as unknown as DOMRectList
  document.elementFromPoint = () => null
}

describe('mountDocumentEditor', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  it('shows a line typed in one editor in the other', () => {
    installCodeMirrorDom()
    const doc = new Y.Doc()
    const undo = new Y.UndoManager(doc.getText('body'))
    const leftHost = document.createElement('div')
    const rightHost = document.createElement('div')
    document.body.append(leftHost, rightHost)
    const left = mountDocumentEditor(leftHost, doc, undo)
    const right = mountDocumentEditor(rightHost, doc, undo)
    left.dispatch({ changes: { from: 0, to: 0, insert: 'Hello' } })
    expect(right.state.doc.toString()).toBe('Hello')
    left.destroy()
    right.destroy()
    undo.destroy()
    doc.destroy()
  })
})
