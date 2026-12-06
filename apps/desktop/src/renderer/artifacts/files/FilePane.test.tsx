/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FilePreviewTarget } from '../../../shared/file-preview'
import { UiProvider } from '../../assistant/ui'
import { FilePane } from './FilePane'

const encoder = new TextEncoder()

function target(name: string, mimeType: string, size = 10): FilePreviewTarget {
  return { mediaId: 'cd'.repeat(32), name, mimeType, size }
}

function bridge(
  bytes: string | null,
  docText?: { ok: true; text: string } | { ok: false; error: string; tooLarge?: true },
) {
  const readBytes = vi.fn(async () =>
    bytes === null
      ? { ok: false as const, error: 'The server is offline.' }
      : { ok: true as const, bytes: encoder.encode(bytes) },
  )
  const readDocText = vi.fn(async () => docText ?? { ok: false as const, error: 'No text.' })
  const open = vi.fn(async () => ({ ok: true as const }))
  const save = vi.fn(async () => ({ ok: true as const }))
  Object.defineProperty(window, 'maru', {
    configurable: true,
    value: { artifacts: { readBytes, readDocText }, localFiles: { open, save, reveal: vi.fn() } },
  })
  return { readBytes, readDocText, open, save }
}

function show(file: FilePreviewTarget) {
  return render(
    <UiProvider container={null}>
      <FilePane target={file} />
    </UiProvider>,
  )
}

const objectUrls = { made: [] as Blob[], revoked: [] as string[] }

URL.createObjectURL = (blob: Blob) => {
  objectUrls.made.push(blob)
  return `blob:test/${String(objectUrls.made.length)}`
}
URL.revokeObjectURL = (url: string) => {
  objectUrls.revoked.push(url)
}

afterEach(() => {
  cleanup()
  objectUrls.made.length = 0
  objectUrls.revoked.length = 0
  Reflect.deleteProperty(window, 'maru')
})

describe('FilePane', () => {
  it('shows text read only, by media id, with the toolbar actions', async () => {
    const { readBytes, open, save } = bridge('const answer = 42\n')
    const { container } = show(target('answer.ts', 'text/plain'))
    expect(await screen.findByText(/answer = 42/)).toBeTruthy()
    expect(readBytes).toHaveBeenCalledWith('cd'.repeat(32), 5 * 1024 * 1024)
    expect(container.querySelector('.cm-content')?.getAttribute('aria-readonly')).toBe('true')
    expect(screen.getByText('Text · 10 B')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open in default app' }))
    expect(open).toHaveBeenCalledWith(`media://${'cd'.repeat(32)}`, 'answer.ts')
    fireEvent.click(screen.getByRole('button', { name: 'Save as…' }))
    expect(save).toHaveBeenCalledWith(`media://${'cd'.repeat(32)}`, 'answer.ts')
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeTruthy()
  })

  it('shows a CSV file as a table and counts the rows under the header', async () => {
    bridge('name,city\n"Kim, Test",Seoul\nLee,Busan\n')
    show(target('people.csv', 'text/csv'))
    expect(await screen.findByRole('columnheader', { name: 'city' })).toBeTruthy()
    expect(screen.getByRole('cell', { name: 'Kim, Test' })).toBeTruthy()
    expect(screen.getByText('2 rows')).toBeTruthy()
  })

  it('pretty-prints JSON', async () => {
    bridge('{"a":[1,2]}')
    const { container } = show(target('data.json', 'application/json'))
    await screen.findByText(/"a"/)
    expect(container.querySelectorAll('.cm-line').length).toBeGreaterThan(3)
    expect(screen.queryByText('Not valid JSON, shown as text.')).toBeNull()
  })

  it('shows the file card for an unknown type without reading the file', () => {
    const { readBytes, open } = bridge('')
    show(target('backup.zip', 'application/zip', 2048))
    expect(screen.getByText('No preview for this type of file.')).toBeTruthy()
    expect(readBytes).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Copy text' })).toBeNull()
    const buttons = screen.getAllByRole('button', { name: 'Open in default app' })
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement)
    expect(open).toHaveBeenCalledWith(`media://${'cd'.repeat(32)}`, 'backup.zip')
  })

  it('shows the file card for a file above the preview limit', () => {
    const { readBytes } = bridge('')
    show(target('huge.log', 'text/plain', 6 * 1024 * 1024))
    expect(screen.getByText('This file is too large to preview.')).toBeTruthy()
    expect(readBytes).not.toHaveBeenCalled()
  })

  it('says why a file could not be read', async () => {
    bridge(null)
    show(target('notes.txt', 'text/plain'))
    expect(
      await screen.findByText('This file could not be shown. The server is offline.'),
    ).toBeTruthy()
  })

  it('shows the text the server reads from an office file, with the layout note', async () => {
    const { readBytes, readDocText } = bridge('', {
      ok: true,
      text: 'Quarterly plan\nOwner: Test Person',
    })
    show(target('plan.docx', ''))
    expect(await screen.findByText(/Quarterly plan/)).toBeTruthy()
    expect(screen.getByText('Text only. Layout, images, and formatting are not kept.')).toBeTruthy()
    expect(readDocText).toHaveBeenCalledWith('cd'.repeat(32))
    expect(readBytes).not.toHaveBeenCalled()
    expect(screen.getByText('Document text · 10 B')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeTruthy()
  })

  it('says when an office file has no text, and why extraction failed', async () => {
    bridge('', { ok: true, text: '  \n' })
    show(target('scan.hwp', ''))
    expect(await screen.findByText('No text was found in this file.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy text' })).toBeNull()
    cleanup()
    bridge('', { ok: false, error: 'This zip is not an HWPX, DOCX, XLSX, or PPTX document.' })
    show(target('broken.pptx', ''))
    expect(
      await screen.findByText(
        'This file could not be shown. This zip is not an HWPX, DOCX, XLSX, or PPTX document.',
      ),
    ).toBeTruthy()
  })

  it('plays audio and video from a blob of the media store bytes', async () => {
    const { readBytes } = bridge('RIFF')
    const { container, unmount } = show(target('note.wav', 'audio/wav'))
    expect(await screen.findByLabelText('Audio: note.wav')).toBeTruthy()
    const audio = container.querySelector('audio')
    expect(audio?.hasAttribute('controls')).toBe(true)
    expect(audio?.getAttribute('src')).toBe('blob:test/1')
    expect(objectUrls.made[0]?.type).toBe('audio/wav')
    expect(readBytes).toHaveBeenCalledWith('cd'.repeat(32), 256 * 1024 * 1024)
    unmount()
    expect(objectUrls.revoked).toContain('blob:test/1')

    bridge('webm')
    const video = show(target('clip.webm', 'video/webm'))
    const element = (await screen.findByLabelText('Video: clip.webm')) as HTMLVideoElement
    expect(element.tagName).toBe('VIDEO')
    fireEvent.error(element)
    expect(await screen.findByText('This file cannot be played here.')).toBeTruthy()
    video.unmount()
  })

  it('shows an image from a blob of the media store bytes', async () => {
    bridge('BM')
    const { container } = show(target('chart.png', 'image/png'))
    await screen.findByRole('img', { name: 'chart.png' })
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/^blob:test\//)
  })
})
