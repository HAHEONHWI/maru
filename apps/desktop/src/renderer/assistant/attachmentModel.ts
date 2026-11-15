import type { AttachmentInfo } from '../../shared/assistant'

export type PreviewImage = {
  src: string
  name: string
  size: number
  mimeType: string
  alt: string
}

export function isImageMime(mimeType: string): boolean {
  return mimeType.startsWith('image/')
}

export function isPreviewable(attachment: AttachmentInfo): boolean {
  return isImageMime(attachment.mimeType) && Boolean(attachment.url)
}

export function toPreviewImage(attachment: AttachmentInfo): PreviewImage | null {
  if (!attachment.url || !isImageMime(attachment.mimeType)) return null
  return {
    src: attachment.url,
    name: attachment.name,
    size: attachment.size,
    mimeType: attachment.mimeType,
    alt: attachment.alt?.trim() || attachment.name,
  }
}

export function previewImagesOf(attachments: readonly AttachmentInfo[]): PreviewImage[] {
  return attachments.flatMap((attachment) => {
    const image = toPreviewImage(attachment)
    return image ? [image] : []
  })
}

export function fileToAttachment(file: File, previewUrl: string | null): AttachmentInfo {
  return {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    ...(previewUrl ? { url: previewUrl } : {}),
  }
}

export type PendingFile = { file: File; previewUrl: string | null }

export function toPendingFile(file: File): PendingFile {
  return {
    file,
    previewUrl: isImageMime(file.type) ? URL.createObjectURL(file) : null,
  }
}

export function revokePending(pending: PendingFile): void {
  if (pending.previewUrl) URL.revokeObjectURL(pending.previewUrl)
}
