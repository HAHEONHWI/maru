import { Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { documentEditorExtensions, registerDocumentEditorExtension } from './extensions'

describe('documentEditorExtensions', () => {
  it('includes a registered extension and drops it when released', () => {
    const extension = Prec.highest(EditorView.editable.of(false))
    const release = registerDocumentEditorExtension(extension)
    expect(documentEditorExtensions()).toContain(extension)
    release()
    expect(documentEditorExtensions()).not.toContain(extension)
  })
})
