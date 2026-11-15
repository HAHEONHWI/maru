import { useEffect, useState } from 'react'
import type { AttachmentInfo } from '../../shared/assistant'
import { AttachmentList, fileToAttachment } from './Attachments'
import { isImageMime } from './attachments'

type Props = {
  files: File[]
  onRemove(index: number): void
}

/** Maps pending composer Files to AttachmentInfo (with object URLs for images) and renders them. */
export function ComposerFiles({ files, onRemove }: Props) {
  const [attachments, setAttachments] = useState<AttachmentInfo[]>(() =>
    files.map((file) => fileToAttachment(file, null)),
  )

  useEffect(() => {
    const urls: string[] = []
    const next = files.map((file) => {
      if (!isImageMime(file.type)) return fileToAttachment(file, null)
      const url = URL.createObjectURL(file)
      urls.push(url)
      return fileToAttachment(file, url)
    })
    setAttachments(next)
    return () => {
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [files])

  return (
    <AttachmentList
      attachments={attachments}
      label="Files to send"
      size="sm"
      removable
      onRemove={onRemove}
    />
  )
}
