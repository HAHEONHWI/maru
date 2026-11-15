import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import type { PreviewImage } from './attachmentModel'
import { usePortalContainer } from './context'
import { formatBytes } from './format'
import { IconButton } from './ui'

type Props = {
  images: PreviewImage[]
  index: number
  open: boolean
  onOpenChange(open: boolean): void
  onIndexChange(index: number): void
}

async function copyImage(image: PreviewImage): Promise<'image' | 'text'> {
  try {
    const response = await fetch(image.src)
    const blob = await response.blob()
    const type = blob.type || image.mimeType
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })])
      return 'image'
    }
  } catch {
    // Fall through to copying the name or URL as text.
  }
  await navigator.clipboard?.writeText(image.src.startsWith('data:') ? image.name : image.src)
  return 'text'
}

function downloadImage(image: PreviewImage): void {
  const anchor = document.createElement('a')
  anchor.href = image.src
  anchor.download = image.name || 'image'
  anchor.rel = 'noreferrer'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

function LightboxBody({
  image,
  index,
  total,
  onIndexChange,
}: {
  image: PreviewImage
  index: number
  total: number
  onIndexChange(index: number): void
}) {
  const [zoomed, setZoomed] = useState(false)
  const [broken, setBroken] = useState(false)
  const [copied, setCopied] = useState(false)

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
          <IconButton label="Download image" icon="download" onClick={() => downloadImage(image)} />
          <IconButton
            label={copied ? 'Copied' : 'Copy image'}
            icon={copied ? 'check' : 'copy'}
            onClick={() => {
              void copyImage(image).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1200)
              })
            }}
          />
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
          />
        )}
      </div>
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
