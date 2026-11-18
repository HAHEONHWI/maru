import type { AttachmentInfo } from '../../shared/assistant'
import { isHttpUrl } from '../../shared/browser'
import { writeClipboardText } from '../clipboard'
import { isGatewayMedia, localPathOf, type PreviewImage } from './attachmentModel'

/** Copy the image bitmap when the clipboard API allows it; otherwise copy a name or URL. */
export async function copyImageToClipboard(image: PreviewImage): Promise<'image' | 'text'> {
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
  await writeClipboardText(image.src.startsWith('data:') ? image.name : image.src)
  return 'text'
}

/** Save as… for the image: the full Gateway file when it has one, else the shown bytes. */
export function saveImageAs(image: PreviewImage): void {
  if (isGatewayMedia(image.localPath) && window.maru?.localFiles?.save) {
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
