import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import { PREVIEW_MAX_EDGE } from '../../shared/local-files'
import type { PreviewImage } from './attachmentModel'
import { usePortalContainer } from './context'
import { formatBytes } from './format'
import { ImageActionMenu, type MenuAnchor } from './ImageActionMenu'
import { openImageTarget, previewOpenTarget, revealLocalImage, saveImageAs } from './imageActions'
import { IconButton } from './ui'
import { useImageCopy } from './useImageCopy'

type Props = {
  images: PreviewImage[]
  index: number
  open: boolean
  onOpenChange(open: boolean): void
  onIndexChange(index: number): void
}

// Thumbnails of files main reads are 144px; ask main for a sharper rendition.
function useLargeRendition(image: PreviewImage): PreviewImage {
  const [src, setSrc] = useState<string | null>(null)
  const { localPath } = image
  useEffect(() => {
    if (!localPath || !window.maru?.localFiles) return
    let cancelled = false
    void window.maru.localFiles.thumbnail(localPath, PREVIEW_MAX_EDGE).then((result) => {
      if (!cancelled && result.ok) setSrc(result.url)
    })
    return () => {
      cancelled = true
    }
  }, [localPath])
  return src ? { ...image, src } : image
}

function LightboxBody({
  image: given,
  index,
  total,
  onIndexChange,
}: {
  image: PreviewImage
  index: number
  total: number
  onIndexChange(index: number): void
}) {
  const image = useLargeRendition(given)
  const [zoomed, setZoomed] = useState(false)
  const [broken, setBroken] = useState(false)
  const { copied, copy } = useImageCopy()
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null)
  const openTarget = previewOpenTarget(image)
  const canReveal = Boolean(image.localPath)

  const caption = [
    image.name,
    image.size > 0 ? formatBytes(image.size) : null,
    image.alt && image.alt !== image.name ? image.alt : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <Dialog.Title className="sr-only">{image.name}</Dialog.Title>
      <div className="lightbox-toolbar">
        <div className="lightbox-toolbar-group">
          <IconButton
            label="Previous image"
            icon="chevronLeft"
            disabled={total < 2}
            onClick={() => onIndexChange((index - 1 + total) % total)}
          />
          <IconButton
            label="Next image"
            icon="chevronRight"
            disabled={total < 2}
            onClick={() => onIndexChange((index + 1) % total)}
          />
          <span className="lightbox-count" aria-live="polite">
            {index + 1} / {total}
          </span>
        </div>
        <div className="lightbox-toolbar-group">
          <IconButton
            label={zoomed ? 'Fit image' : 'Zoom image'}
            icon={zoomed ? 'zoomOut' : 'zoomIn'}
            onClick={() => setZoomed((value) => !value)}
          />
          <IconButton label="Save as…" icon="download" onClick={() => saveImageAs(image)} />
          <IconButton
            label={copied ? 'Copied' : 'Copy image'}
            icon={copied ? 'check' : 'copy'}
            onClick={() => copy(image)}
          />
          {openTarget && (
            <IconButton
              label="Open in default app"
              icon={openTarget.kind === 'http' ? 'globe' : 'file'}
              onClick={() => {
                void openImageTarget(openTarget)
              }}
            />
          )}
          {canReveal && (
            <IconButton
              label="Reveal file"
              icon="folder"
              onClick={() => {
                void revealLocalImage(image.localPath)
              }}
            />
          )}
          <Dialog.Close asChild>
            <IconButton label="Close" icon="close" />
          </Dialog.Close>
        </div>
      </div>
      <div className="lightbox-stage" data-zoomed={zoomed || undefined}>
        {broken ? (
          <div className="lightbox-fallback" role="status">
            <p>Could not load this image.</p>
            <p className="lightbox-fallback-name">{image.name}</p>
          </div>
        ) : (
          <img
            className="lightbox-image"
            src={image.src}
            alt={image.alt}
            data-zoomed={zoomed || undefined}
            onError={() => setBroken(true)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenuAnchor({ x: event.clientX, y: event.clientY })
            }}
          />
        )}
      </div>
      <ImageActionMenu
        image={image}
        open={menuAnchor !== null}
        onOpenChange={(next) => {
          if (!next) setMenuAnchor(null)
        }}
        anchor={menuAnchor}
      />
      <p id="lightbox-caption" className="lightbox-caption">
        {caption}
      </p>
    </>
  )
}

export function ImageLightbox({ images, index, open, onOpenChange, onIndexChange }: Props) {
  const container = usePortalContainer()
  const image = images[index]

  useEffect(() => {
    if (!open || images.length < 2) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onIndexChange((index - 1 + images.length) % images.length)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        onIndexChange((index + 1) % images.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, images.length, index, onIndexChange])

  if (!image) return null

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim lightbox-scrim" data-align="center">
          <Dialog.Content
            className="lightbox"
            aria-describedby="lightbox-caption"
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            <LightboxBody
              key={`${image.src}-${index}`}
              image={image}
              index={index}
              total={images.length}
              onIndexChange={onIndexChange}
            />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
