/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { resetCatalog } from '../catalog'
import { setDocumentsApi } from '../client'
import { mountDocumentEditor } from '../editorView'
import { createDocumentsMemory } from '../memory'
import { setDocumentLinkTargets } from './draw'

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
  document.body.replaceChildren()
})

function mount(body: string) {
  installCodeMirrorDom()
  const doc = new Y.Doc()
  const undo = new Y.UndoManager(doc.getText('body'))
  doc.getText('body').insert(0, body)
  const host = document.createElement('div')
  document.body.append(host)
  const view = mountDocumentEditor(host, doc, undo)
  view.dispatch({ selection: { anchor: view.state.doc.length } })
  return { view, host, doc, undo }
}

describe('document link drawing', () => {
  it('draws the current title and updates it when the target is renamed', () => {
    const { view, host, doc, undo } = mount('[Old name](maru://document/document-plan)\n\n')
    setDocumentLinkTargets(view, [{ id: 'document-plan', title: 'Project plan', aliases: [] }])
    expect(host.querySelector('.cm-md-doc-link')?.textContent).toBe('Project plan')
    setDocumentLinkTargets(view, [{ id: 'document-plan', title: 'Renamed plan', aliases: [] }])
    expect(host.querySelector('.cm-md-doc-link')?.textContent).toBe('Renamed plan')
    expect(view.state.doc.toString()).toContain('[Old name](maru://document/document-plan)')
    view.destroy()
    undo.destroy()
    doc.destroy()
  })

  it('offers Create document for an unresolved title', () => {
    setDocumentsApi(createDocumentsMemory())
    const { view, host, doc, undo } = mount('[[Missing]]\n\n')
    setDocumentLinkTargets(view, [])
    const button = host.querySelector('.cm-md-doc-link')
    if (!(button instanceof HTMLButtonElement)) throw new Error('missing link')
    button.click()
    const offer = host.querySelector('.cm-md-link-offer button')
    expect(offer?.textContent).toBe('Create document "Missing"')
    if (!(offer instanceof HTMLButtonElement)) throw new Error('missing offer')
    offer.click()
    expect(view.state.doc.toString()).toMatch(
      /^\[Missing\]\(maru:\/\/document\/document-[0-9a-f]+\)/,
    )
    view.destroy()
    undo.destroy()
    doc.destroy()
  })
})
