/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { printPdf } from './pdfPrint'

const revoked: string[] = []
URL.revokeObjectURL = (url: string) => {
  revoked.push(url)
}
HTMLImageElement.prototype.decode = () => Promise.resolve()

afterEach(() => {
  revoked.length = 0
  vi.restoreAllMocks()
})

describe('printPdf', () => {
  it('prints the drawn pages alone, sized to the first page, then cleans up', async () => {
    const seen: { pages: number; printing: boolean; size: string }[] = []
    vi.spyOn(window, 'print').mockImplementation(() => {
      seen.push({
        pages: document.querySelectorAll('.file-print-root img').length,
        printing: document.body.classList.contains('file-printing'),
        size: [...document.head.querySelectorAll('style')].map((s) => s.textContent).join(''),
      })
    })
    await printPdf({
      async printPages(onPage) {
        onPage('blob:page/1', 612, 792)
        onPage('blob:page/2', 612, 792)
      },
    })
    expect(seen).toEqual([
      { pages: 2, printing: true, size: '@page { size: 612pt 792pt; margin: 0; }' },
    ])
    window.dispatchEvent(new Event('afterprint'))
    expect(document.querySelector('.file-print-root')).toBeNull()
    expect(document.body.classList.contains('file-printing')).toBe(false)
    expect(revoked).toEqual(['blob:page/1', 'blob:page/2'])
  })

  it('cleans up and passes on a page that could not be drawn', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    await expect(
      printPdf({
        async printPages(onPage) {
          onPage('blob:page/1', 612, 792)
          throw new Error('A page could not be drawn.')
        },
      }),
    ).rejects.toThrow('A page could not be drawn.')
    expect(print).not.toHaveBeenCalled()
    expect(revoked).toEqual(['blob:page/1'])
  })
})
