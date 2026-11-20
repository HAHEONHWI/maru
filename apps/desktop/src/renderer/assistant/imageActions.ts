import type { AttachmentInfo } from '../../shared/assistant'
import { isHttpUrl } from '../../shared/browser'
import { writeClipboardImage, writeClipboardText } from '../clipboard'
import { isRemoteMedia } from '../../shared/local-files'
import { localPathOf, type PreviewImage } from './attachmentModel'

/** `image` put the bitmap on the clipboard; `link` copied the remote URL instead. */
export type ImageCopyResult = 'image' | 'link'

async function bytesOf(src: string): Promise<Uint8Array> {
  const response = await fetch(src)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** Re-encode what the browser can show as PNG, for formats main cannot decode (e.g. WebP). */
async function pngBytesOf(src: string): Promise<Uint8Array> {
  const element = new Image()
  if (isHttpUrl(src)) element.crossOrigin = 'anonymous'
  element.src = src
  await element.decode()
  const canvas = document.createElement('canvas')
  canvas.width = element.naturalWidth
  canvas.height = element.naturalHeight
  const context = canvas.getContext('2d')
  if (!context || !canvas.width || !canvas.height) throw new Error('Cannot draw image')
  context.drawImage(element, 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Cannot encode image')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * Copy the image bitmap through the main-process clipboard (navigator.clipboard
 * is denied by the app's permission handler). Main reads local files and
 * Gateway media itself so the original, not the shown rendition, is copied.
 * Only a remote image whose pixels the renderer cannot read falls back to its link.
 */
export async function copyImageToClipboard(image: PreviewImage): Promise<ImageCopyResult> {
  if (image.localPath) {
    try {
      await writeClipboardImage({ path: image.localPath })
      return 'image'
    } catch {
      // The file may live on another machine; fall back to the shown source.
    }
  }
  const remote = isHttpUrl(image.src)
  // The renderer CSP (`connect-src 'self' data: blob:`) blocks fetching http(s) images.
  if (!remote && image.src) {
    try {
      await writeClipboardImage({ bytes: await bytesOf(image.src) })
      return 'image'
    } catch {
      // Main could not decode these bytes; try a PNG re-encode below.
    }
  }
  if (image.src) {
    try {
      await writeClipboardImage({ bytes: await pngBytesOf(image.src) })
      return 'image'
    } catch {
      if (!remote) throw new Error('Could not copy this image.')
    }
  }
  const link = image.openUrl ?? (remote ? image.src : null)
  if (!link) throw new Error('Could not copy this image.')
  await writeClipboardText(link)
  return 'link'
}

/** Save as… for the image: the full media file when it has one, else the shown bytes. */
export function saveImageAs(image: PreviewImage): void {
  if (isRemoteMedia(image.localPath) && window.maru?.localFiles?.save) {
    void window.maru.localFiles.save(image.localPath, image.name)
    return
  }
  const anchor = document.createElement('a')
  anchor.href = image.src
  anchor.download = image.name || 'image'
  anchor.rel = 'noreferrer'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

export type ImageOpenTarget = { kind: 'local'; path: string } | { kind: 'http'; url: string } | null

export function imageOpenTarget(attachment: AttachmentInfo): ImageOpenTarget {
  const localPath = localPathOf(attachment)
  if (localPath) return { kind: 'local', path: localPath }
  if (attachment.url && isHttpUrl(attachment.url)) return { kind: 'http', url: attachment.url }
  return null
}

/** Where Open in default app goes for a preview: its local path, else its http(s) URL. */
export function previewOpenTarget(image: PreviewImage): ImageOpenTarget {
  if (image.localPath) return { kind: 'local', path: image.localPath }
  if (image.openUrl) return { kind: 'http', url: image.openUrl }
  return null
}

export async function openImageTarget(target: ImageOpenTarget): Promise<void> {
  if (!target) return
  if (target.kind === 'local' && window.maru?.localFiles) {
    await window.maru.localFiles.open(target.path)
    return
  }
  if (target.kind === 'http' && window.maru?.browser) {
    await window.maru.browser.openExternal(target.url)
  }
}

export async function revealLocalImage(path: string | null | undefined): Promise<void> {
  if (!path || !window.maru?.localFiles) return
  await window.maru.localFiles.reveal(path)
}
