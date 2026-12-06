import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pdfjsViewerCss } from '../electron.vite.config'

const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const viewerCssPath = join(pdfjsDir, 'web', 'pdf_viewer.css')

type Transform = (code: string, id: string) => { code: string } | null

function builtViewerCss(): string {
  const transform = pdfjsViewerCss().transform as Transform
  const result = transform(readFileSync(viewerCssPath, 'utf8'), viewerCssPath)
  if (!result) throw new Error('the pdf.js viewer stylesheet was not transformed')
  return result.code
}

function topLevelSelectors(css: string): string[] {
  const selectors: string[] = []
  let depth = 0
  let prelude = ''
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (char === '{') {
      if (depth === 0) selectors.push(...prelude.split(',').map((part) => part.trim()))
      depth += 1
      prelude = ''
    } else if (char === '}') {
      depth -= 1
      prelude = ''
    } else if (char === ';') {
      prelude = ''
    } else {
      prelude += char
    }
  }
  return selectors
}

describe('pdf.js viewer stylesheet', () => {
  it('has no rule that reaches the app sidebar', () => {
    const selectors = topLevelSelectors(builtViewerCss())

    expect(selectors.filter((selector) => /^\.sidebar(?![\w-])/.test(selector))).toEqual([])
    expect(selectors).toContain('.pdfViewer .page')
  })
})
