import { describe, expect, it, vi } from 'vitest'
import { copyTerminalSelection, pasteTerminalText, textFromPasteEvent } from './clipboardActions'

describe('copyTerminalSelection', () => {
  it('copies when there is a selection and returns true to consume the key', () => {
    const writeText = vi.fn(async () => undefined)
    const handled = copyTerminalSelection(
      { hasSelection: () => true, getSelection: () => 'ls -la' },
      writeText,
    )
    expect(handled).toBe(true)
    expect(writeText).toHaveBeenCalledWith('ls -la')
  })

  it('leaves the key alone when there is no selection', () => {
    const writeText = vi.fn(async () => undefined)
    expect(
      copyTerminalSelection({ hasSelection: () => false, getSelection: () => 'x' }, writeText),
    ).toBe(false)
    expect(
      copyTerminalSelection({ hasSelection: () => true, getSelection: () => '' }, writeText),
    ).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })
})

describe('pasteTerminalText', () => {
  it('pastes through term.paste so bracketed paste stays intact', () => {
    const paste = vi.fn()
    pasteTerminalText({ paste }, 'one\ntwo\n')
    expect(paste).toHaveBeenCalledWith('one\ntwo\n')
  })

  it('does not strip a trailing newline and skips empty text', () => {
    const paste = vi.fn()
    pasteTerminalText({ paste }, 'line\n')
    expect(paste).toHaveBeenCalledWith('line\n')
    paste.mockClear()
    pasteTerminalText({ paste }, '')
    expect(paste).not.toHaveBeenCalled()
  })
})

describe('textFromPasteEvent', () => {
  it('reads plain text from clipboardData', () => {
    expect(
      textFromPasteEvent({
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? 'pasted' : ''),
        } as DataTransfer,
      }),
    ).toBe('pasted')
    expect(textFromPasteEvent({ clipboardData: null })).toBe('')
  })
})
