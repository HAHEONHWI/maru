import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { AttachmentInfo } from '../../shared/assistant'
import { isHttpUrl } from '../../shared/browser'
import { THUMB_MAX_EDGE } from '../../shared/local-files'
import {
  downscaleImageUrl,
  fileKindIcon,
  fileKindOf,
  isPreviewable,
  localPathOf,
  previewImagesOf,
  toPreviewImage,
  type PreviewImage,
} from './attachmentModel'
import { formatBytes } from './format'
import { Icon } from './icons'
import { ImageLightbox } from './ImageLightbox'
import { Hint } from './ui'

async function openAttachment(attachment: AttachmentInfo): Promise<void> {
  const localPath = localPathOf(attachment)
  if (localPath && window.maru?.localFiles) {
    await window.maru.localFiles.open(localPath)
    return
  }
  if (attachment.url && isHttpUrl(attachment.url) && window.maru?.browser) {
    await window.maru.browser.openExternal(attachment.url)
  }
}

async function revealAttachment(attachment: AttachmentInfo): Promise<void> {
  const localPath = localPathOf(attachment)
  if (!localPath || !window.maru?.localFiles) return
  await window.maru.localFiles.reveal(localPath)
}

type ChipProps = {
  attachment: AttachmentInfo
  removable?: boolean
  onRemove?: () => void
}

function AttachmentChip({ attachment, removable = false, onRemove }: ChipProps) {
  const kind = fileKindOf(attachment)
  const localPath = localPathOf(attachment)
  const http = attachment.url && isHttpUrl(attachment.url) ? attachment.url : null
  const canOpen = Boolean(localPath || http)
  const canReveal = Boolean(localPath)

  const body = (
    <>
      <Icon name={fileKindIcon(kind)} size={14} />
      <span className="attachment-name">{attachment.name}</span>
      {attachment.size > 0 && (
        <span className="attachment-size">{formatBytes(attachment.size)}</span>
      )}
    </>
  )

  return (
    <li className="attachment-chip" data-removable={removable || undefined} data-kind={kind}>
      {canOpen ? (
        <button
          type="button"
          className="attachment-chip-open"
          onClick={() => {
            void openAttachment(attachment)
          }}
          aria-label={`Open ${attachment.name}`}
        >
          {body}
        </button>
      ) : (
        <span className="attachment-chip-static" title="File is not available on this device">
          {body}
        </span>
      )}
      {canReveal && (
        <Hint label="Reveal in folder">
          <button
            type="button"
            className="attachment-chip-more"
            aria-label={`Reveal ${attachment.name} in folder`}
            onClick={() => {
              void revealAttachment(attachment)
            }}
          >
            <Icon name="folder" size={12} />
          </button>
        </Hint>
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
  attachmentIndex: number
  size: 'sm' | 'md'
  removable?: boolean
  onRemove?: () => void
  onOpen(): void
  setResolved: Dispatch<SetStateAction<Record<number, string>>>
}

function ImageThumb({
  attachment,
  attachmentIndex,
  size,
  removable = false,
  onRemove,
  onOpen,
  setResolved,
}: ThumbProps) {
  const preview = toPreviewImage(attachment)
  const localPath = localPathOf(attachment)
  const sourceKey = preview?.src ?? null
  const resolveKey = `${sourceKey ?? ''}|${localPath ?? ''}`
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null)
  const [displaySrc, setDisplaySrc] = useState<string | null>(() => sourceKey)
  const [localFailed, setLocalFailed] = useState(false)
  const [activeKey, setActiveKey] = useState(resolveKey)
  if (activeKey !== resolveKey) {
    setActiveKey(resolveKey)
    setBrokenSrc(null)
    setDisplaySrc(sourceKey)
    setLocalFailed(false)
  }
  const loadFailed = Boolean(displaySrc && brokenSrc === displaySrc)
  const unresolved = !displaySrc && !localPath

  useEffect(() => {
    let cancelled = false
    let created: string | null = null

    const run = async () => {
      let source = sourceKey
      if (!source && localPath && window.maru?.localFiles) {
        const result = await window.maru.localFiles.thumbnail(localPath, THUMB_MAX_EDGE)
        if (cancelled) return
        if (!result.ok) {
          setDisplaySrc(null)
          setLocalFailed(true)
          return
        }
        source = result.url
      }
      if (!source) {
        if (!cancelled) {
          setDisplaySrc(null)
          if (localPath) setLocalFailed(true)
        }
        return
      }
      const scaled = await downscaleImageUrl(source, THUMB_MAX_EDGE)
      if (cancelled) {
        if (scaled !== source && scaled.startsWith('blob:')) URL.revokeObjectURL(scaled)
        return
      }
      if (scaled !== source && scaled.startsWith('blob:')) created = scaled
      setDisplaySrc(scaled)
      setResolved((current) =>
        current[attachmentIndex] === scaled ? current : { ...current, [attachmentIndex]: scaled },
      )
    }

    void run()
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [sourceKey, localPath, attachmentIndex, setResolved])

  if (loadFailed || unresolved || localFailed) {
    return <AttachmentChip attachment={attachment} removable={removable} onRemove={onRemove} />
  }

  return (
    <li className="attachment-thumb" data-size={size}>
      <button
        type="button"
        className="attachment-thumb-button"
        onClick={onOpen}
        aria-label={`Open ${attachment.name}`}
        aria-busy={!displaySrc || undefined}
        disabled={!displaySrc}
      >
        {displaySrc ? (
          <img
            className="attachment-thumb-image"
            src={displaySrc}
            alt={preview?.alt ?? attachment.name}
            loading="lazy"
            decoding="async"
            onError={() => setBrokenSrc(displaySrc)}
          />
        ) : null}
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
  const [resolved, setResolved] = useState<Record<number, string>>({})

  if (!attachments.length) return null

  const images: PreviewImage[] = attachments.flatMap((attachment, index) => {
    const base = toPreviewImage(attachment)
    const src = resolved[index] ?? base?.src
    if (!src || !isPreviewable(attachment)) return []
    return [
      {
        src,
        name: attachment.name,
        size: attachment.size,
        mimeType: attachment.mimeType,
        alt: attachment.alt?.trim() || attachment.name,
      },
    ]
  })

  // Keep gallery order stable even before local thumbs resolve.
  const gallery = images.length > 0 ? images : previewImagesOf(attachments)

  const openAt = (attachmentIndex: number) => {
    let imageIndex = -1
    for (let i = 0; i <= attachmentIndex; i += 1) {
      const candidate = attachments[i]
      if (candidate && isPreviewable(candidate)) imageIndex += 1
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
              attachmentIndex={index}
              size={size}
              removable={removable}
              onRemove={onRemove ? () => onRemove(index) : undefined}
              onOpen={() => openAt(index)}
              setResolved={setResolved}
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
        images={gallery}
        index={lightbox.index}
        open={lightbox.open}
        onOpenChange={(open) => setLightbox((current) => ({ ...current, open }))}
        onIndexChange={(index) => setLightbox((current) => ({ ...current, index }))}
      />
    </>
  )
}
