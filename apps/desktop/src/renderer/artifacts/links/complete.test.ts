/** @vitest-environment jsdom */
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { setDocumentsApi } from '../client'
import { createDocumentsMemory } from '../memory'
import { resetCatalog } from '../catalog'
import { linkCompletionSource } from './complete'
import { linkTargetsField, setLinkTargets } from './targets'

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

describe('link completion', () => {
  it('inserts an id link for [[Proj and keeps Create last', () => {
    installCodeMirrorDom()
    setDocumentsApi(createDocumentsMemory())
    let state = EditorState.create({
      doc: '[[Proj',
      extensions: [linkTargetsField],
    })
    state = state.update({
      effects: setLinkTargets.of([
        { id: 'document-plan', title: 'Project plan', aliases: ['roadmap'] },
      ]),
    }).state
    const result = linkCompletionSource(new CompletionContext(state, state.doc.length, false))
    if (!result) throw new Error('missing completion')
    expect(result.options.at(-1)?.label).toBe('Create "Proj"')
    const option = result.options.find((item) => item.label === 'Project plan')
    if (!option || typeof option.apply !== 'function') throw new Error('missing Project plan')
    const parent = document.createElement('div')
    document.body.append(parent)
    const view = new EditorView({ state, parent })
    if (result.from === undefined) throw new Error('missing from')
    option.apply(view, option, result.from, result.to ?? state.doc.length)
    expect(view.state.doc.toString()).toBe('[Project plan](maru://document/document-plan)')
    view.destroy()
  })
})
