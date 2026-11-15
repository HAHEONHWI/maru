// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AttachmentInfo } from '../../shared/assistant'
import { AttachmentList } from './Attachments'
import { UiProvider } from './ui'

afterEach(cleanup)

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
}

function renderList(attachments: AttachmentInfo[]) {
  render(<AttachmentList attachments={attachments} label="Attachments" />, {
    wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider>,
  })
}

describe('AttachmentList', () => {
  it('renders image thumbnails and file chips together', () => {
    renderList([png, zip])
    expect(screen.getByRole('button', { name: 'Open board.png' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Board photo' })).toBeTruthy()
    expect(screen.getByText('bundle.zip')).toBeTruthy()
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
    expect(screen.queryByRole('button', { name: 'Open board.png' })).toBeNull()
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
