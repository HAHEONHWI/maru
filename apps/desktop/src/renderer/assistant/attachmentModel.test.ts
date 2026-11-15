import { describe, expect, it } from 'vitest'
import type { AttachmentInfo } from '../../shared/assistant'
import { isImageMime, isPreviewable, previewImagesOf, toPreviewImage } from './attachmentModel'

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

  it('only previewable images with a loadable url open as thumbnails', () => {
    expect(isPreviewable(image)).toBe(true)
    expect(isPreviewable(mediaOnly)).toBe(false)
    expect(isPreviewable(pdf)).toBe(false)
  })

  it('builds lightbox entries from previewable attachments only', () => {
    expect(toPreviewImage(image)).toEqual({
      src: image.url,
      name: 'shot.png',
      size: 12,
      mimeType: 'image/png',
      alt: 'A shot',
    })
    expect(previewImagesOf([pdf, mediaOnly, image])).toEqual([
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
