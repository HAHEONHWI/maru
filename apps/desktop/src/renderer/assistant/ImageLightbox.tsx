import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import { PREVIEW_MAX_EDGE } from '../../shared/local-files'
import type { PreviewImage } from './attachmentModel'
import { useT } from '../i18n'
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
  const t = useT()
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
            label={t('composer.image.previous')}
            icon="chevronLeft"
            disabled={total < 2}
            onClick={() => onIndexChange((index - 1 + total) % total)}
          />
          <IconButton
            label={t('composer.image.next')}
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
            label={zoomed ? t('composer.image.fit') : t('composer.image.zoom')}
            icon={zoomed ? 'zoomOut' : 'zoomIn'}
            onClick={() => setZoomed((value) => !value)}
          />
          <IconButton
            label={t('composer.saveAs')}
            icon="download"
            onClick={() => saveImageAs(image)}
          />
          <IconButton
            label={copied ? t('common.copied') : t('composer.image.copy')}
            icon={copied ? 'check' : 'copy'}
            onClick={() => copy(image)}
          />
          {openTarget && (
            <IconButton
              label={t('composer.image.openInDefaultApp')}
              icon={openTarget.kind === 'http' ? 'globe' : 'file'}
              onClick={() => {
                void openImageTarget(openTarget, image.name)
              }}
            />
          )}
          {canReveal && (
            <IconButton
              label={t('composer.image.reveal')}
              icon="folder"
              onClick={() => {
                void revealLocalImage(image.localPath, image.name)
              }}
            />
          )}
          <Dialog.Close asChild>
            <IconButton label={t('common.close')} icon="close" />
          </Dialog.Close>
        </div>
      </div>
      <div className="lightbox-stage" data-zoomed={zoomed || undefined}>
        {broken ? (
          <div className="lightbox-fallback" role="status">
            <p>{t('composer.image.loadFailed')}</p>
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
