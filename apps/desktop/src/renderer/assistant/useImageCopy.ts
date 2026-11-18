import { useState } from 'react'
import { copyImageToClipboard } from './imageActions'
import type { PreviewImage } from './attachmentModel'
import { showToast } from './toasts'

/** Copy image with brief Copied feedback; a toast says when only the link or nothing was copied. */
export function useImageCopy() {
  const [copied, setCopied] = useState(false)
  const copy = (image: PreviewImage) => {
    void copyImageToClipboard(image)
      .then((result) => {
        if (result === 'link') showToast('Copied image link (the image itself could not be read)')
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => {
        showToast("Couldn't copy image")
      })
  }
  return { copied, copy, reset: () => setCopied(false) }
}
