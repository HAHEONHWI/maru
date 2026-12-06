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

function bridge(bytes: string | null) {
  const readBytes = vi.fn(async () =>
    bytes === null
      ? { ok: false as const, error: 'The server is offline.' }
      : { ok: true as const, bytes: encoder.encode(bytes) },
  )
  const open = vi.fn(async () => ({ ok: true as const }))
  const save = vi.fn(async () => ({ ok: true as const }))
  Object.defineProperty(window, 'maru', {
    configurable: true,
    value: { artifacts: { readBytes }, localFiles: { open, save, reveal: vi.fn() } },
  })
  return { readBytes, open, save }
}

function show(file: FilePreviewTarget) {
  return render(
    <UiProvider container={null}>
      <FilePane target={file} />
    </UiProvider>,
  )
}

afterEach(() => {
  cleanup()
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
})
