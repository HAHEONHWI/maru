import { Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { noteEditorExtensions, registerNoteEditorExtension } from './extensions'

describe('noteEditorExtensions', () => {
  it('includes a registered extension and drops it when released', () => {
    const extension = Prec.highest(EditorView.editable.of(false))
    const release = registerNoteEditorExtension(extension)
    expect(noteEditorExtensions()).toContain(extension)
    release()
    expect(noteEditorExtensions()).not.toContain(extension)
  })
})
