/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import type { DocumentCreateInput } from '../../../shared/documents'
import { resetCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { documentAlert, setDocumentAlert } from '../commands'
import { mountDocumentEditor } from '../editorView'
import { createDocumentsMemory } from '../memory'
import { insertDroppedFiles } from './paste'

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

afterEach(() => {
  setDocumentsApi(null)
  resetCatalog()
  setDocumentAlert(null)
  document.body.replaceChildren()
})

function mount() {
  installCodeMirrorDom()
  const doc = new Y.Doc()
  const undo = new Y.UndoManager(doc.getText('body'))
  const host = document.createElement('div')
  document.body.append(host)
  const view = mountDocumentEditor(host, doc, undo)
  return { view, host, doc, undo }
}

describe('document paste', () => {
  it('shows a pasted image at once and keeps a markdown file as an attachment', async () => {
    const api = createDocumentsMemory()
    let created = 0
    setDocumentsApi({
      ...api,
      create: async (input: DocumentCreateInput) => {
        created += 1
        return api.create(input)
      },
    })
    const { view, host, doc, undo } = mount()
    const png = new Uint8Array([137, 80, 78, 71])
    await insertDroppedFiles(view, [new File([png], 'map.png', { type: 'image/png' })])
    const image = host.querySelector('img.cm-md-image')
    expect(image?.getAttribute('src')?.startsWith('blob:')).toBe(true)
    expect(view.state.doc.toString()).toMatch(/^!\[map\.png\]\(maru:\/\/media\/[0-9a-f]{64}\)\n\n$/)
    const cursor = view.state.selection.main.head
    expect(view.state.doc.lineAt(cursor).number).toBeGreaterThan(1)

    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '' } })
    await insertDroppedFiles(view, [new File(['# Hi'], 'readme.md', { type: 'text/markdown' })])
    expect(created).toBe(0)
    expect(view.state.doc.toString()).toMatch(
      /^\[readme\.md\]\(maru:\/\/media\/[0-9a-f]{64}\)\n\n$/,
    )
    view.destroy()
    undo.destroy()
    doc.destroy()
  })

  it('reports the file size limit', async () => {
    const api = createDocumentsMemory()
    setDocumentsApi({
      ...api,
      stageMedia: async () => {
        throw new Error('A file is at most 100 MB.')
      },
    })
    const { view, doc, undo } = mount()
    await insertDroppedFiles(view, [
      new File([new Uint8Array([1])], 'big.png', { type: 'image/png' }),
    ])
    expect(documentAlert()).toBe('A file is at most 100 MB.')
    view.destroy()
    undo.destroy()
    doc.destroy()
  })
})
