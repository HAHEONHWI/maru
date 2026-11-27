import { useState } from 'react'
import { t } from '../i18n'
import { copyImageToClipboard } from './imageActions'
import type { PreviewImage } from './attachmentModel'
import { showToast } from './toasts'

export function useImageCopy() {
  const [copied, setCopied] = useState(false)
  const copy = (image: PreviewImage) => {
    void copyImageToClipboard(image)
      .then((result) => {
        if (result === 'link') showToast(t('composer.image.copiedLink'))
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      })
      .catch(() => {
        showToast(t('composer.image.copyFailedToast'))
      })
  }
  return { copied, copy, reset: () => setCopied(false) }
}
