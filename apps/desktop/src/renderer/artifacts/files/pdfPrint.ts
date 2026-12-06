import type { PdfViewerHandle } from './pdfjs'

let pending: (() => void) | null = null

export async function printPdf(handle: Pick<PdfViewerHandle, 'printPages'>): Promise<void> {
  pending?.()
  const root = document.createElement('div')
  root.className = 'file-print-root'
  const style = document.createElement('style')
  const urls: string[] = []
  const images: HTMLImageElement[] = []
  let size: string | null = null
  const cleanup = () => {
    if (pending !== cleanup) return
    pending = null
    window.removeEventListener('afterprint', cleanup)
    document.body.classList.remove('file-printing')
    root.remove()
    style.remove()
    for (const url of urls) URL.revokeObjectURL(url)
  }
  pending = cleanup
  try {
    await handle.printPages((url, width, height) => {
      urls.push(url)
      size ??= `${String(width)}pt ${String(height)}pt`
      const sheet = document.createElement('div')
      sheet.className = 'file-print-page'
      const image = document.createElement('img')
      image.alt = ''
      image.src = url
      images.push(image)
      sheet.append(image)
      root.append(sheet)
    })
    await Promise.all(images.map((image) => image.decode().catch(() => undefined)))
    if (pending !== cleanup) return
    style.textContent = `@page { size: ${size ?? 'auto'}; margin: 0; }`
    document.head.append(style)
    document.body.append(root)
    document.body.classList.add('file-printing')
    window.addEventListener('afterprint', cleanup)
    window.print()
  } catch (error) {
    cleanup()
    throw error
  }
}
