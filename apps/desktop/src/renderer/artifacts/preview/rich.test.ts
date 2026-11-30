/** @vitest-environment jsdom */
import { syntaxTreeAvailable } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentEditorExtensions } from '../extensions'
import { diagramFrameSize } from './diagram'
import { readFrontMatter, frontMatterSpan } from './frontMatter'
import { blockMathEnd } from './math'
import { documentPreview } from './preview'

const views: EditorView[] = []

function installCodeMirrorDom(): void {
  const rect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 40,
    height: 16,
    toJSON() {
      return {}
    },
  }
  Range.prototype.getBoundingClientRect = () => rect as DOMRect
  Range.prototype.getClientRects = () =>
    ({
      0: rect,
      item: (index: number) => (index === 0 ? rect : null),
      length: 1,
      [Symbol.iterator]: function* () {
        yield rect
      },
    }) as unknown as DOMRectList
  document.elementFromPoint = () => null
  const svgProto = SVGElement.prototype as SVGElement & {
    getComputedTextLength(): number
    getBBox(): DOMRect
  }
  svgProto.getComputedTextLength = () => 12
  svgProto.getBBox = () => rect as DOMRect
}

function mount(body: string): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: body,
      selection: { anchor: body.length },
      extensions: [...documentEditorExtensions(), documentPreview()],
    }),
  })
  views.push(view)
  return view
}

async function appear(view: EditorView, selector: string): Promise<Element> {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const found = view.dom.querySelector(selector)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`missing ${selector}`)
}

const RICH = [
  '---',
  'title: Field report',
  'place: north',
  'tags:',
  '  - water',
  '  - bank',
  '---',
  '',
  'The bank is $x^2$.',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '```mermaid',
  'graph LR',
  '  A-->B',
  '```',
  '',
  'Away.',
].join('\n')

beforeEach(installCodeMirrorDom)

afterEach(() => {
  for (const view of views) view.destroy()
  views.length = 0
  document.body.replaceChildren()
})

describe('front matter parsing', () => {
  it('reads a mapping and rejects a broken document', () => {
    const span = frontMatterSpan('---\ntitle: Field report\n---\n')
    expect(span?.body).toBe('title: Field report')
    expect(readFrontMatter(span?.body ?? '')).toEqual({
      ok: true,
      rows: [{ key: 'title', value: 'Field report' }],
    })
    expect(readFrontMatter('title: [broken').ok).toBe(false)
    expect(readFrontMatter('- just a list').ok).toBe(false)
    expect(blockMathEnd('$$E = mc^2$$\n')).toBe('$$E = mc^2$$'.length)
    expect(diagramFrameSize('<svg height="80" viewBox="0 0 120 40"></svg>')).toEqual({
      width: 120,
      height: 80,
    })
  })
})

describe('document math, diagrams, and front matter', () => {
  it('draws properties, math, and a sandboxed diagram from a fixture', async () => {
    const view = mount(RICH)
    const header = view.dom.querySelector('.cm-md-frontmatter')
    expect(header?.getAttribute('aria-label')).toBe('Properties')
    expect(header?.textContent).toContain('Field report')
    expect(header?.textContent).toContain('north')
    expect(header?.textContent).toContain('water, bank')
    expect(view.dom.textContent).not.toContain('---')

    const inline = await appear(view, '.cm-md-math:not(.cm-md-math-block) .katex')
    expect(inline.textContent).toContain('x')
    const block = await appear(view, '.cm-md-math-block .katex')
    expect(block.textContent).toContain('E')

    const frame = await appear(view, 'iframe.cm-md-diagram-frame')
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toContain('<svg')
    expect((frame as HTMLIFrameElement).style.height).toMatch(/^\d+px$/)
    expect(view.dom.textContent).toContain('Away.')
  }, 20000)

  it('shows invalid front matter inline and still draws the rest', async () => {
    const view = mount(
      ['---', 'title: [broken', '---', '', '# River', '', 'The **bank**.', '', 'Away.'].join('\n'),
    )
    const alert = view.dom.querySelector('.cm-md-frontmatter-error')
    expect(alert?.getAttribute('role')).toBe('alert')
    expect(alert?.textContent).toBe('This front matter is not valid YAML.')
    expect(view.dom.textContent).toContain('title:')
    expect(view.dom.querySelector('.cm-md-h1')?.textContent).toBe('River')
    expect(view.dom.querySelector('.cm-md-strong')?.textContent).toBe('bank')
  })

  it('leaves dollars inside code as code and draws math in a heading', async () => {
    const view = mount(['# The $x$ bank', '', 'Use `$not$` here.', '', 'Away.'].join('\n'))
    const math = await appear(view, '.cm-md-math .katex')
    expect(math.textContent).toContain('x')
    const heading = [...view.dom.querySelectorAll('.cm-md-h1')]
      .map((node) => node.textContent)
      .join('')
    expect(heading).toContain('The')
    expect(heading).toContain('bank')
    expect(view.dom.querySelector('.cm-md-code')?.textContent).toBe('$not$')
    expect(view.dom.querySelectorAll('.katex')).toHaveLength(1)
  })

  it('draws math, quotes, and marks once a slow first parse catches up', async () => {
    const body = [
      'River notes.',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '```mermaid',
      'graph LR',
      '  A-->B',
      '```',
      '',
      '> quoted',
      '',
      'The *river* bends.',
      '',
      'Away.',
    ].join('\n')
    let now = Date.now()
    const slowClock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000))
    const view = mount(body)
    slowClock.mockRestore()
    expect(syntaxTreeAvailable(view.state, body.length)).toBe(false)
    const deadline = Date.now() + 15000
    while (!syntaxTreeAvailable(view.state, body.length) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(syntaxTreeAvailable(view.state, body.length)).toBe(true)
    process.stderr.write(`DBG ${view.dom.querySelector('.cm-md-quote')?.outerHTML}\n`)
    expect(view.dom.querySelector('.cm-md-quote')).not.toBeNull()
    expect(view.dom.querySelector('.cm-md-em')?.textContent).toBe('river')
    expect(view.dom.querySelector('.cm-md-math-block')?.textContent).toContain('E')
    expect(view.dom.querySelector('.cm-md-diagram')).not.toBeNull()
  })

  it('keeps the document when a diagram cannot be drawn', async () => {
    const view = mount(
      ['# River', '', '```mermaid', 'this is not a diagram', '```', '', 'Away.'].join('\n'),
    )
    const alert = await appear(view, '.cm-md-diagram-error')
    expect(alert.textContent).toBe('This diagram could not be drawn.')
    expect(view.dom.querySelector('.cm-md-h1')?.textContent).toBe('River')
  }, 20000)
})
