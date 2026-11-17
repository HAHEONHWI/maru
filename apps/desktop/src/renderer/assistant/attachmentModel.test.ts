import { describe, expect, it } from 'vitest'
import type { AttachmentInfo } from '../../shared/assistant'
import {
  fileKindIcon,
  fileKindOf,
  isImageMime,
  isPreviewable,
  localPathOf,
  previewImagesOf,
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
  ref: 'media://inbound/hidden---1.png',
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
    expect(isImageMime('application/pdf')).toBe(false)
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

  it('treats absolute paths as local files and media:// as remote-only', () => {
    expect(localPathOf(localImage)).toBe('/tmp/desk.png')
    expect(localPathOf(mediaOnly)).toBeNull()
    expect(isPreviewable(image)).toBe(true)
    expect(isPreviewable(localImage)).toBe(true)
    expect(isPreviewable(mediaOnly)).toBe(false)
    expect(isPreviewable(pdf)).toBe(false)
  })

  it('builds lightbox entries from attachments that already have a loadable url', () => {
    expect(toPreviewImage(image)).toEqual({
      src: image.url,
      name: 'shot.png',
      size: 12,
      mimeType: 'image/png',
      alt: 'A shot',
    })
    expect(toPreviewImage(localImage)).toBeNull()
    expect(previewImagesOf([pdf, mediaOnly, image, localImage])).toEqual([
      {
        src: image.url,
        name: 'shot.png',
        size: 12,
        mimeType: 'image/png',
        alt: 'A shot',
      },
    ])
  })
})
