import { describe, expect, it } from 'vitest'
import { MAX_ATTACHMENT_BYTES } from '../../../shared/assistant'
import { classifyPaste, filesToDropInput, type PasteData } from './dropPaste'

function data(partial: Partial<PasteData> & Pick<PasteData, 'getData'>): PasteData {
  return { files: [], items: [], ...partial }
}

describe('classifyPaste', () => {
  it('keeps plain text and ignores an empty clipboard', () => {
    expect(
      classifyPaste(data({ getData: (type) => (type === 'text/plain' ? 'ls\n' : '') })),
    ).toEqual({ kind: 'text', text: 'ls\n' })
    expect(classifyPaste(null)).toEqual({ kind: 'empty' })
    expect(classifyPaste(data({ getData: () => '' }))).toEqual({ kind: 'empty' })
  })

  it('treats Finder files as files even when the clipboard also has text', () => {
    const file = new File(['a'], 'note.txt')
    expect(
      classifyPaste(
        data({
          files: [file],
          getData: () => 'note.txt',
        }),
      ),
    ).toEqual({ kind: 'files', files: [file] })
  })

  it('treats a file URL list as paths when the clipboard has no file objects', () => {
    expect(
      classifyPaste(
        data({
          getData: (type) =>
            type === 'text/uri-list'
              ? 'file:///srv/note.txt\r\n#\r\nfile:///srv/my%20file.txt'
              : 'note.txt',
        }),
      ),
    ).toEqual({ kind: 'paths', paths: ['/srv/note.txt', '/srv/my file.txt'] })
  })

  it('reads a screenshot from a file item when the file list is empty', () => {
    const image = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })
    expect(
      classifyPaste(
        data({
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }],
          getData: () => '',
        }),
      ),
    ).toEqual({ kind: 'files', files: [image] })
  })
})

describe('filesToDropInput', () => {
  it('uses a filesystem path when the bridge has one', async () => {
    const file = new File(['hello'], 'note.txt')
    const built = await filesToDropInput([file], () => '/srv/note.txt')
    expect(built).toEqual({ input: { paths: ['/srv/note.txt'], files: [] }, reason: null })
  })

  it('sends image bytes when the paste has no path and refuses an oversized blob', async () => {
    const image = new File([new Uint8Array([9, 9])], 'shot.png', { type: 'image/png' })
    const huge = new File([new Uint8Array([1])], 'big.png', { type: 'image/png' })
    Object.defineProperty(huge, 'size', { value: MAX_ATTACHMENT_BYTES + 1 })
    const built = await filesToDropInput([image, huge], () => null)
    expect(built.reason).toBe('big.png is over the 20.0 MB limit.')
    expect(built.input.paths).toEqual([])
    expect(built.input.files).toEqual([
      { name: 'shot.png', bytes: new Uint8Array([9, 9]), png: true },
    ])
  })
})
