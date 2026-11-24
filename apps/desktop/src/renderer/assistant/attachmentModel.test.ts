import { describe, expect, it, vi } from 'vitest'
import type { AttachmentInfo } from '../../shared/assistant'
import {
  fileKindIcon,
  fileKindOf,
  fileToAttachment,
  isImageFile,
  isImageMime,
  isPreviewable,
  localPathOf,
  mimeTypeOfFile,
  previewImagesOf,
  revokePending,
  toPendingFile,
  toPreviewImage,
} from './attachmentModel'

const image: AttachmentInfo = {
  name: 'shot.png',
  mimeType: 'image/png',
  size: 12,
  url: 'data:image/png;base64,aaaa',
  alt: 'A shot',
}

const mediaOnly: AttachmentInfo = {
  name: 'hidden.png',
  mimeType: 'image/png',
  size: 0,
  ref: `media://${'b'.repeat(64)}`,
}

const localImage: AttachmentInfo = {
  name: 'desk.png',
  mimeType: 'image/png',
  size: 40,
  ref: '/tmp/desk.png',
}

const pdf: AttachmentInfo = {
  name: 'notes.pdf',
  mimeType: 'application/pdf',
  size: 100,
}

describe('attachment preview helpers', () => {
  it('detects image mime types', () => {
    expect(isImageMime('image/png')).toBe(true)
    expect(isImageMime('IMAGE/JPEG')).toBe(true)
    expect(isImageMime('application/pdf')).toBe(false)
  })

  it('treats empty-type screenshot files as images and builds object URLs', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:shot')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const shot = new File([new Uint8Array([1, 2, 3])], 'Screenshot 1.3 MB.png', { type: '' })
    expect(isImageFile(shot)).toBe(true)
    expect(mimeTypeOfFile(shot)).toBe('image/png')
    const pending = toPendingFile(shot)
    expect(pending.previewUrl).toBe('blob:shot')
    expect(create).toHaveBeenCalledOnce()
    revokePending(pending)
    expect(revoke).toHaveBeenCalledWith('blob:shot')
    create.mockRestore()
    revoke.mockRestore()
  })

  it('maps mime types and extensions to file kinds and icons', () => {
    expect(fileKindOf(pdf)).toBe('pdf')
    expect(fileKindIcon('pdf')).toBe('filePdf')
    expect(fileKindOf({ name: 'readme.md', mimeType: 'text/markdown' })).toBe('text')
    expect(fileKindOf({ name: 'main.ts', mimeType: 'text/plain' })).toBe('code')
    expect(fileKindOf({ name: 'bundle.zip', mimeType: 'application/zip' })).toBe('archive')
    expect(fileKindOf({ name: 'clip.mp3', mimeType: 'audio/mpeg' })).toBe('audio')
    expect(fileKindOf({ name: 'clip.mp4', mimeType: 'video/mp4' })).toBe('video')
    expect(fileKindOf({ name: 'sheet.csv', mimeType: 'text/csv' })).toBe('spreadsheet')
    expect(
      fileKindOf({
        name: 'brief.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ).toBe('document')
    expect(fileKindOf({ name: 'blob.bin', mimeType: 'application/octet-stream' })).toBe('generic')
  })

  it('treats absolute paths and Maru Server media as files the desktop can load', () => {
    expect(localPathOf(localImage)).toBe('/tmp/desk.png')
    expect(localPathOf(mediaOnly)).toBe(`media://${'b'.repeat(64)}`)
    expect(localPathOf({ ...mediaOnly, ref: 'media://outbound/x.png' })).toBeNull()
    expect(localPathOf({ ...mediaOnly, ref: `media://${'a'.repeat(64)}` })).toBe(
      `media://${'a'.repeat(64)}`,
    )
    expect(isPreviewable(image)).toBe(true)
    expect(isPreviewable(localImage)).toBe(true)
    expect(isPreviewable(mediaOnly)).toBe(true)
    expect(isPreviewable(pdf)).toBe(false)
  })

  it('builds lightbox entries from attachments that already have a loadable url', () => {
    expect(toPreviewImage(image)).toEqual({
      src: image.url,
      name: 'shot.png',
      size: 12,
      mimeType: 'image/png',
      alt: 'A shot',
      localPath: null,
      openUrl: null,
    })
    expect(toPreviewImage(localImage)).toBeNull()
    expect(
      toPreviewImage({
        name: 'remote.jpg',
        mimeType: 'image/jpeg',
        size: 9,
        url: 'https://example.com/remote.jpg',
      }),
    ).toEqual({
      src: 'https://example.com/remote.jpg',
      name: 'remote.jpg',
      size: 9,
      mimeType: 'image/jpeg',
      alt: 'remote.jpg',
      localPath: null,
      openUrl: 'https://example.com/remote.jpg',
    })
    expect(previewImagesOf([pdf, mediaOnly, image, localImage])).toEqual([
      {
        src: image.url,
        name: 'shot.png',
        size: 12,
        mimeType: 'image/png',
        alt: 'A shot',
        localPath: null,
        openUrl: null,
      },
    ])
  })

  it('shows an NFD Korean file name as NFC', () => {
    const composed = '계획.html'
    const decomposed = composed.normalize('NFD')
    expect(decomposed).not.toBe(composed)
    const file = new File(['x'], decomposed, { type: 'text/html' })
    expect(fileToAttachment(file, null).name).toBe(composed)
  })
})
