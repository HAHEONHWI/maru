import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import type { AttachmentInfo } from '../../shared/assistant'
import { isHttpUrl } from '../../shared/browser'
import { THUMB_MAX_EDGE } from '../../shared/local-files'
import {
  downscaleImageUrl,
  fileKindIcon,
  fileKindOf,
  isGatewayMedia,
  isPreviewable,
  localPathOf,
  previewImagesOf,
  toPreviewImage,
  type PreviewImage,
} from './attachmentModel'
import { usePortalContainer } from './context'
import { formatBytes } from './format'
import { Icon } from './icons'
import {
  copyImageToClipboard,
  imageOpenTarget,
  openImageTarget,
  revealLocalImage,
  saveImageAs,
} from './imageActions'
import { ImageLightbox } from './ImageLightbox'
import { Hint, IconButton } from './ui'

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
  const fromGateway = isGatewayMedia(localPath)
  const canReveal = Boolean(localPath) && !fromGateway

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
      {fromGateway && (
        <Hint label="Save as…">
          <button
            type="button"
            className="attachment-chip-more"
            aria-label={`Save ${attachment.name}`}
            onClick={() => {
              void window.maru?.localFiles?.save(localPath, attachment.name)
            }}
          >
            <Icon name="download" size={12} />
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

function ImageActionMenu({
  image,
  attachment,
  open,
  onOpenChange,
  anchor,
}: {
  image: PreviewImage
  attachment: AttachmentInfo
  open: boolean
  onOpenChange(open: boolean): void
  anchor: { x: number; y: number } | null
}) {
  const container = usePortalContainer()
  const openTarget = imageOpenTarget(attachment)
  const canReveal = Boolean(localPathOf(attachment))
  const [copied, setCopied] = useState(false)

  return (
    <DropdownMenu.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setCopied(false)
      }}
    >
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="attachment-thumb-menu-anchor"
          style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() => {
              void copyImageToClipboard(image).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1200)
              })
            }}
          >
            <Icon name={copied ? 'check' : 'copy'} />
            <span className="menu-item-title">{copied ? 'Copied' : 'Copy image'}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => saveImageAs(image)}>
            <Icon name="download" />
            <span className="menu-item-title">Save as…</span>
          </DropdownMenu.Item>
          {openTarget && (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                void openImageTarget(openTarget)
              }}
            >
              <Icon name={openTarget.kind === 'http' ? 'globe' : 'file'} />
              <span className="menu-item-title">Open in default app</span>
            </DropdownMenu.Item>
          )}
          {canReveal && (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                void revealLocalImage(localPathOf(attachment))
              }}
            >
              <Icon name="folder" />
              <span className="menu-item-title">Reveal file</span>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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
  /** Hover toolbar and context menu for message images. */
  actions?: boolean
}

function ImageThumb({
  attachment,
  attachmentIndex,
  size,
  removable = false,
  onRemove,
  onOpen,
  setResolved,
  actions = false,
}: ThumbProps) {
  const preview = toPreviewImage(attachment)
  const localPath = localPathOf(attachment)
  const sourceKey = preview?.src ?? null
  const resolveKey = `${sourceKey ?? ''}|${localPath ?? ''}`
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null)
  const [displaySrc, setDisplaySrc] = useState<string | null>(() => sourceKey)
  const [localFailed, setLocalFailed] = useState(false)
  const [activeKey, setActiveKey] = useState(resolveKey)
  const [menuOpen, setMenuOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  const [copied, setCopied] = useState(false)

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

  const image: PreviewImage = {
    src: displaySrc ?? preview?.src ?? '',
    name: attachment.name,
    size: attachment.size,
    mimeType: attachment.mimeType,
    alt: preview?.alt ?? attachment.name,
    localPath,
    openUrl: preview?.openUrl ?? null,
  }
  const openTarget = imageOpenTarget(attachment)
  const canReveal = Boolean(localPath)

  const openMenuAt = (x: number, y: number) => {
    setAnchor({ x, y })
    setMenuOpen(true)
  }

  return (
    <li className="attachment-thumb" data-size={size} data-actions={actions || undefined}>
      <button
        type="button"
        className="attachment-thumb-button"
        onClick={onOpen}
        onContextMenu={
          actions
            ? (event) => {
                event.preventDefault()
                openMenuAt(event.clientX, event.clientY)
              }
            : undefined
        }
        aria-label={`Open ${attachment.name}`}
        aria-busy={!displaySrc || undefined}
        aria-haspopup={actions ? 'menu' : undefined}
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
      {actions && displaySrc && (
        <div className="attachment-thumb-actions">
          <IconButton
            label={copied ? 'Copied' : 'Copy image'}
            icon={copied ? 'check' : 'copy'}
            iconSize={12}
            size="sm"
            className="icon-button attachment-thumb-action"
            onClick={() => {
              void copyImageToClipboard(image).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1200)
              })
            }}
          />
          <IconButton
            label="Save as…"
            icon="download"
            iconSize={12}
            size="sm"
            className="icon-button attachment-thumb-action"
            onClick={() => saveImageAs(image)}
          />
          {openTarget && (
            <IconButton
              label="Open in default app"
              icon={openTarget.kind === 'http' ? 'globe' : 'file'}
              iconSize={12}
              size="sm"
              className="icon-button attachment-thumb-action"
              onClick={() => {
                void openImageTarget(openTarget)
              }}
            />
          )}
          {canReveal && (
            <IconButton
              label="Reveal file"
              icon="folder"
              iconSize={12}
              size="sm"
              className="icon-button attachment-thumb-action"
              onClick={() => {
                void revealLocalImage(localPath)
              }}
            />
          )}
          <IconButton
            label="More actions"
            icon="more"
            iconSize={12}
            size="sm"
            className="icon-button attachment-thumb-action"
            onClick={(event) => {
              const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
              openMenuAt(rect.left, rect.bottom)
            }}
          />
        </div>
      )}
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
      {actions && (
        <ImageActionMenu
          image={image}
          attachment={attachment}
          open={menuOpen}
          onOpenChange={(next) => {
            setMenuOpen(next)
            if (!next) setAnchor(null)
          }}
          anchor={anchor}
        />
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
  /**
   * `above-bubble` places a thumbnail grid above the text bubble and enables
   * hover / context-menu image actions. `inline` keeps chips and thumbs with the text.
   */
  placement?: 'inline' | 'above-bubble'
}

export function AttachmentList({
  attachments,
  label,
  size = 'md',
  removable = false,
  onRemove,
  placement = 'inline',
}: ListProps) {
  const [lightbox, setLightbox] = useState<{ open: boolean; index: number }>({
    open: false,
    index: 0,
  })
  const [resolved, setResolved] = useState<Record<number, string>>({})

  if (!attachments.length) return null

  const images: PreviewImage[] = attachments.flatMap((attachment, index) => {
    const base = toPreviewImage(attachment)
    const src = base?.src ?? resolved[index]
    if (!src || !isPreviewable(attachment)) return []
    return [
      {
        src,
        name: attachment.name,
        size: attachment.size,
        mimeType: attachment.mimeType,
        alt: attachment.alt?.trim() || attachment.name,
        localPath: localPathOf(attachment),
        openUrl: base?.openUrl ?? null,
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

  const listClass =
    size === 'sm'
      ? 'composer-files'
      : placement === 'above-bubble'
        ? 'message-images'
        : 'attachment-list'

  return (
    <>
      <ul className={listClass} aria-label={label}>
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
              actions={placement === 'above-bubble'}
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
