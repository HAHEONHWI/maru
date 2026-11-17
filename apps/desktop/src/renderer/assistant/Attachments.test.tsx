// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentInfo } from '../../shared/assistant'
import { AttachmentList } from './Attachments'
import { UiProvider } from './ui'

/** Shapes `parseMessage` produces for Gateway image content / `__openclaw.media` rows. */
const transcriptImageFromContent: AttachmentInfo = {
  name: 'shot.png',
  mimeType: 'image/png',
  size: 12,
  url: 'data:image/png;base64,iVBORw0KGgo=',
  alt: 'Desk screenshot',
}

const transcriptImageFromMedia: AttachmentInfo = {
  name: 'shot.jpg',
  mimeType: 'image/jpeg',
  size: 99,
  url: 'https://example.com/shot.jpg',
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'maru')
})

const png: AttachmentInfo = {
  name: 'board.png',
  mimeType: 'image/png',
  size: 2048,
  url: 'data:image/png;base64,iVBORw0KGgo=',
  alt: 'Board photo',
}

const zip: AttachmentInfo = {
  name: 'bundle.zip',
  mimeType: 'application/zip',
  size: 4096,
  localPath: '/tmp/bundle.zip',
}

function renderList(attachments: AttachmentInfo[]) {
  render(<AttachmentList attachments={attachments} label="Attachments" />, {
    wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider>,
  })
}

describe('AttachmentList', () => {
  it('renders image thumbnails and typed file cards together', () => {
    renderList([png, zip])
    expect(screen.getByRole('button', { name: 'Open board.png' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Board photo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open bundle.zip' })).toBeTruthy()
    expect(screen.getByText('4 KB')).toBeTruthy()
  })

  it('opens a lightbox with download and copy actions', () => {
    renderList([png])
    fireEvent.click(screen.getByRole('button', { name: 'Open board.png' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('board.png · 2 KB · Board photo')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Download image' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Copy image' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Zoom image' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('falls back to a chip when the thumbnail fails to load', () => {
    renderList([png])
    fireEvent.error(screen.getByRole('img', { name: 'Board photo' }))
    expect(screen.queryByRole('img', { name: 'Board photo' })).toBeNull()
    expect(screen.getByText('board.png')).toBeTruthy()
  })

  it('keeps media:// images as chips without a thumbnail', () => {
    renderList([
      {
        name: 'remote.png',
        mimeType: 'image/png',
        size: 10,
        ref: 'media://inbound/remote---1.png',
      },
    ])
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText('remote.png')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Open remote.png' })).toBeNull()
  })

  it('opens local files through main and offers reveal in folder', async () => {
    const open = vi.fn(async () => ({ ok: true as const }))
    const reveal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { localFiles: { open, reveal, thumbnail: vi.fn(), pathForFile: () => null } },
    })

    renderList([zip])
    fireEvent.click(screen.getByRole('button', { name: 'Open bundle.zip' }))
    expect(open).toHaveBeenCalledWith('/tmp/bundle.zip')

    fireEvent.click(screen.getByRole('button', { name: 'Reveal bundle.zip in folder' }))
    expect(reveal).toHaveBeenCalledWith('/tmp/bundle.zip')
  })

  it('renders inline thumbnails from real-shaped Gateway user transcript rows', () => {
    renderList([transcriptImageFromContent])
    expect(screen.getByRole('img', { name: 'Desk screenshot' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open shot.png' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('renders http media from __openclaw.media transcript fixtures inline', () => {
    renderList([transcriptImageFromMedia])
    expect(screen.getByRole('img', { name: 'shot.jpg' })).toBeTruthy()
  })

  it('moves between images with arrow keys in the lightbox', () => {
    renderList([
      png,
      {
        name: 'second.png',
        mimeType: 'image/png',
        size: 512,
        url: 'data:image/png;base64,bbbb',
        alt: 'Second',
      },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Open board.png' }))
    expect(screen.getByText('1 / 2')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('2 / 2')).toBeTruthy()
    expect(screen.getByText('second.png · 512 B · Second')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('1 / 2')).toBeTruthy()
  })
})
