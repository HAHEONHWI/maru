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

const transcriptLocalImage: AttachmentInfo = {
  name: 'desk.png',
  mimeType: 'image/png',
  size: 40,
  url: 'data:image/png;base64,iVBORw0KGgo=',
  localPath: '/tmp/desk.png',
  alt: 'Local desk photo',
}

/** What `parseMessage` makes of a `__openclaw.media` fact for an image sent from Maru. */
const sentGatewayImage: AttachmentInfo = {
  name: 'Screenshot 2026-11-18 at 7.33.20 PM.png',
  mimeType: 'image/png',
  size: 1_500_000,
  ref: 'media://inbound/Screenshot-2026-11-18---ab12.png',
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

function renderList(
  attachments: AttachmentInfo[],
  placement: 'inline' | 'above-bubble' = 'inline',
) {
  render(<AttachmentList attachments={attachments} label="Attachments" placement={placement} />, {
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

  it('opens a lightbox with Save as, copy, and close actions', () => {
    renderList([png])
    fireEvent.click(screen.getByRole('button', { name: 'Open board.png' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('board.png · 2 KB · Board photo')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Save as…' })).toBeTruthy()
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

  it('shows a sent Gateway image as a thumbnail read through main', async () => {
    const thumbnail = vi.fn(async () => ({
      ok: true as const,
      url: 'data:image/png;base64,iVBORw0KGgo=',
      width: 144,
      height: 90,
    }))
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { localFiles: { open: vi.fn(), reveal: vi.fn(), thumbnail, pathForFile: () => null } },
    })

    renderList([sentGatewayImage], 'above-bubble')
    expect(
      await screen.findByRole('img', { name: 'Screenshot 2026-11-18 at 7.33.20 PM.png' }),
    ).toBeTruthy()
    expect(thumbnail).toHaveBeenCalledWith(sentGatewayImage.ref, 144)

    fireEvent.click(
      screen.getByRole('button', { name: 'Open Screenshot 2026-11-18 at 7.33.20 PM.png' }),
    )
    expect(within(screen.getByRole('dialog')).getByRole('img')).toBeTruthy()
    expect(thumbnail).toHaveBeenCalledWith(sentGatewayImage.ref, 2048)
  })

  it('keeps a sent Gateway image as a chip when main cannot read it', async () => {
    const thumbnail = vi.fn(async () => ({ ok: false as const, error: 'File not found.' }))
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { localFiles: { open: vi.fn(), reveal: vi.fn(), thumbnail, pathForFile: () => null } },
    })

    renderList([sentGatewayImage], 'above-bubble')
    expect(
      await screen.findByText('Screenshot 2026-11-18 at 7.33.20 PM.png', {
        selector: '.attachment-chip .attachment-name',
      }),
    ).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('offers Open and Save for a file the bot sent through the Gateway', () => {
    const open = vi.fn(async () => ({ ok: true as const }))
    const save = vi.fn(async () => ({ ok: true as const }))
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: {
        localFiles: { open, save, reveal: vi.fn(), thumbnail: vi.fn(), pathForFile: () => null },
      },
    })
    const report = {
      name: 'report.pdf',
      mimeType: 'application/pdf',
      size: 0,
      ref: '/__openclaw__/assistant-media?source=notes%2Freport.pdf&sessionKey=agent%3Atest-box%3Amain',
    }

    renderList([report])
    fireEvent.click(screen.getByRole('button', { name: 'Open report.pdf' }))
    expect(open).toHaveBeenCalledWith(report.ref)
    fireEvent.click(screen.getByRole('button', { name: 'Save report.pdf' }))
    expect(save).toHaveBeenCalledWith(report.ref, 'report.pdf')
    expect(screen.queryByRole('button', { name: 'Reveal report.pdf in folder' })).toBeNull()
  })

  it('saves an image the bot sent at full size from the Gateway', async () => {
    const save = vi.fn(async () => ({ ok: true as const }))
    const thumbnail = vi.fn(async () => ({
      ok: true as const,
      url: 'data:image/png;base64,iVBORw0KGgo=',
      width: 144,
      height: 144,
    }))
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: {
        localFiles: { open: vi.fn(), save, reveal: vi.fn(), thumbnail, pathForFile: () => null },
      },
    })
    const avatar = {
      name: 'avatar-01.png',
      mimeType: 'image/png',
      size: 8605,
      ref: '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full',
      alt: 'avatar-01.png',
    }

    renderList([avatar], 'above-bubble')
    expect(await screen.findByRole('img', { name: 'avatar-01.png' })).toBeTruthy()
    const [saveButton] = screen.getAllByRole('button', { name: 'Save as…' })
    if (saveButton) fireEvent.click(saveButton)
    expect(save).toHaveBeenCalledWith(avatar.ref, 'avatar-01.png')
  })

  it('opens local files through main and offers reveal in folder', async () => {
    const open = vi.fn(async () => ({ ok: true as const }))
    const reveal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: {
        localFiles: {
          open,
          reveal,
          thumbnail: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
          pathForFile: () => null,
        },
      },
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

  it('places message images in an above-bubble grid with hover actions', () => {
    renderList([png, transcriptImageFromMedia], 'above-bubble')
    const grid = screen.getByRole('list', { name: 'Attachments' })
    expect(grid.className).toContain('message-images')
    expect(within(grid).getAllByRole('img')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Copy image' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Save as…' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Open in default app' })).toBeTruthy()
  })

  it('offers Reveal file and Open in default app for local transcript images', () => {
    const open = vi.fn(async () => ({ ok: true as const }))
    const reveal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: {
        localFiles: {
          open,
          reveal,
          thumbnail: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
          pathForFile: () => null,
        },
      },
    })

    renderList([transcriptLocalImage], 'above-bubble')
    fireEvent.click(screen.getByRole('button', { name: 'Open in default app' }))
    expect(open).toHaveBeenCalledWith('/tmp/desk.png')
    fireEvent.click(screen.getByRole('button', { name: 'Reveal file' }))
    expect(reveal).toHaveBeenCalledWith('/tmp/desk.png')
  })

  it('opens the image action menu from the context menu', async () => {
    renderList([png], 'above-bubble')
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Open board.png' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Copy image')).toBeTruthy()
    expect(within(menu).getByText('Save image as…')).toBeTruthy()
  })

  it('right-clicking the lightbox image offers Copy image and Save image as…', async () => {
    const writeImage = vi.fn(async (_source: unknown) => undefined)
    const writeText = vi.fn(async (_text: string) => undefined)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { clipboard: { writeImage, writeText, readText: vi.fn() } },
    })
    renderList([png])
    fireEvent.click(screen.getByRole('button', { name: 'Open board.png' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.contextMenu(within(dialog).getByRole('img', { name: 'Board photo' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Save image as…')).toBeTruthy()
    fireEvent.click(within(menu).getByText('Copy image'))
    await vi.waitFor(() => expect(writeImage).toHaveBeenCalledTimes(1))
    expect(writeImage.mock.lastCall?.[0]).toHaveProperty('bytes')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('the lightbox Copy button copies the image, not the file name', async () => {
    const writeImage = vi.fn(async (_source: unknown) => undefined)
    const writeText = vi.fn(async (_text: string) => undefined)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { clipboard: { writeImage, writeText, readText: vi.fn() } },
    })
    renderList([png])
    fireEvent.click(screen.getByRole('button', { name: 'Open board.png' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Copy image' }))
    await vi.waitFor(() => expect(writeImage).toHaveBeenCalledTimes(1))
    expect(writeText).not.toHaveBeenCalledWith('board.png')
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
  })

  it('exposes Open and Reveal in the lightbox for local files', () => {
    const open = vi.fn(async () => ({ ok: true as const }))
    const reveal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: {
        localFiles: {
          open,
          reveal,
          thumbnail: vi.fn(async () => ({ ok: false as const, error: 'n/a' })),
          pathForFile: () => null,
        },
      },
    })

    renderList([transcriptLocalImage], 'above-bubble')
    fireEvent.click(screen.getByRole('button', { name: 'Open desk.png' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open in default app' }))
    expect(open).toHaveBeenCalledWith('/tmp/desk.png')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reveal file' }))
    expect(reveal).toHaveBeenCalledWith('/tmp/desk.png')
  })
})
