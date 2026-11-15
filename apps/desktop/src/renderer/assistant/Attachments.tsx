import { useEffect, useState } from 'react'
import type { AttachmentInfo } from '../../shared/assistant'
import { isImageMime, isPreviewable, previewImagesOf, toPreviewImage } from './attachments'
import { formatBytes } from './format'
import { Icon } from './icons'
import { ImageLightbox } from './ImageLightbox'

type ChipProps = {
  attachment: AttachmentInfo
  removable?: boolean
  onRemove?: () => void
}

function AttachmentChip({ attachment, removable = false, onRemove }: ChipProps) {
  return (
    <li className="attachment-chip" data-removable={removable || undefined}>
      <Icon name={isImageMime(attachment.mimeType) ? 'image' : 'file'} size={14} />
      <span className="attachment-name">{attachment.name}</span>
      {attachment.size > 0 && (
        <span className="attachment-size">{formatBytes(attachment.size)}</span>
      )}
      {removable && onRemove && (
        <button
          type="button"
          className="chip-remove"
          aria-label={`Remove ${attachment.name}`}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </li>
  )
}

type ThumbProps = {
  attachment: AttachmentInfo
  size: 'sm' | 'md'
  removable?: boolean
  onRemove?: () => void
  onOpen(): void
}

function ImageThumb({ attachment, size, removable = false, onRemove, onOpen }: ThumbProps) {
  const [broken, setBroken] = useState(false)
  const preview = toPreviewImage(attachment)

  useEffect(() => {
    setBroken(false)
  }, [attachment.url])

  if (!preview || broken) {
    return (
      <AttachmentChip attachment={attachment} removable={removable} onRemove={onRemove} />
    )
  }

  return (
    <li className="attachment-thumb" data-size={size}>
      <button
        type="button"
        className="attachment-thumb-button"
        onClick={onOpen}
        aria-label={`Open ${attachment.name}`}
      >
        <img
          className="attachment-thumb-image"
          src={preview.src}
          alt={preview.alt}
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
        />
      </button>
      <div className="attachment-thumb-meta">
        <span className="attachment-name">{attachment.name}</span>
        {attachment.size > 0 && (
          <span className="attachment-size">{formatBytes(attachment.size)}</span>
        )}
      </div>
      {removable && onRemove && (
        <button
          type="button"
          className="chip-remove attachment-thumb-remove"
          aria-label={`Remove ${attachment.name}`}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </li>
  )
}

type ListProps = {
  attachments: AttachmentInfo[]
  label: string
  size?: 'sm' | 'md'
  removable?: boolean
  onRemove?(index: number): void
}

export function AttachmentList({
  attachments,
  label,
  size = 'md',
  removable = false,
  onRemove,
}: ListProps) {
  const [lightbox, setLightbox] = useState<{ open: boolean; index: number }>({
    open: false,
    index: 0,
  })
  if (!attachments.length) return null

  const images = previewImagesOf(attachments)
  const openAt = (attachmentIndex: number) => {
    let imageIndex = -1
    for (let i = 0; i <= attachmentIndex; i += 1) {
      if (isPreviewable(attachments[i]!)) imageIndex += 1
    }
    if (imageIndex < 0) return
    setLightbox({ open: true, index: imageIndex })
  }

  return (
    <>
      <ul className={size === 'sm' ? 'composer-files' : 'attachment-list'} aria-label={label}>
        {attachments.map((attachment, index) =>
          isPreviewable(attachment) ? (
            <ImageThumb
              key={`${attachment.name}-${index}`}
              attachment={attachment}
              size={size}
              removable={removable}
              onRemove={onRemove ? () => onRemove(index) : undefined}
              onOpen={() => openAt(index)}
            />
          ) : (
            <AttachmentChip
              key={`${attachment.name}-${index}`}
              attachment={attachment}
              removable={removable}
              onRemove={onRemove ? () => onRemove(index) : undefined}
            />
          ),
        )}
      </ul>
      <ImageLightbox
        images={images}
        index={lightbox.index}
        open={lightbox.open}
        onOpenChange={(open) => setLightbox((current) => ({ ...current, open }))}
        onIndexChange={(index) => setLightbox((current) => ({ ...current, index }))}
      />
    </>
  )
}

export function fileToAttachment(file: File, previewUrl: string | null): AttachmentInfo {
  return {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    ...(previewUrl ? { url: previewUrl } : {}),
  }
}
