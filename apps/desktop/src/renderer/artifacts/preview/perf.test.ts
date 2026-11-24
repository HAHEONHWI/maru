/** @vitest-environment jsdom */
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { documentEditorExtensions } from '../extensions'
import { documentPreview } from './preview'
import { setPreviewWorkTracking, takePreviewWork } from './previewWork'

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

describe('document preview performance', () => {
  afterEach(() => {
    setPreviewWorkTracking(false)
    document.body.replaceChildren()
  })

  it('types and moves in a 2000-line document', () => {
    installCodeMirrorDom()
    const lines = ['# Title', '']
    for (let index = 0; index < 2000; index += 1) {
      lines.push(`Line ${String(index)} has **bold** and [a link](https://example.com).`)
    }
    const body = lines.join('\n')
    const parent = document.createElement('div')
    document.body.append(parent)
    setPreviewWorkTracking(true)
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: body,
        selection: { anchor: body.length },
        extensions: [...documentEditorExtensions(), documentPreview()],
      }),
    })
    const built = takePreviewWork()
    view.dispatch({ selection: { anchor: 0 } })
    view.dispatch({ changes: { from: 0, insert: 'a' }, selection: { anchor: 0 } })
    takePreviewWork()
    view.dispatch({ changes: { from: 0, insert: 'b' }, selection: { anchor: 0 } })
    const typed = takePreviewWork()
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    const moved = takePreviewWork()
    expect(view.state.doc.lines).toBeGreaterThan(2000)
    expect(view.state.doc.sliceString(0, 2)).toBe('ba')
    expect(built.inline).toBeGreaterThan(view.state.doc.length / 2)
    expect(typed.block).toBe(0)
    expect(typed.line).toBe(0)
    expect(typed.inline).toBeGreaterThan(0)
    expect(typed.inline).toBeLessThan(built.inline / 20)
    expect(moved.block).toBe(0)
    expect(moved.line).toBe(0)
    expect(moved.inline).toBeGreaterThan(0)
    expect(moved.inline).toBeLessThan(built.inline / 20)
    view.destroy()
  })
})
