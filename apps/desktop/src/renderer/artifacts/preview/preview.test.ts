/** @vitest-environment jsdom */
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { documentEditorExtensions } from '../extensions'
import { mountDocumentEditor } from '../editorView'
import { documentMediaSignature, signedMediaUrl, type MediaSignature } from './mediaUrl'
import { documentPreview } from './preview'

const ID = 'ab'.repeat(32)
const SIGN: MediaSignature = {
  origin: 'https://example.com',
  device: 'desk',
  expires: 1_700_000_000,
  signature: 'c2ln',
}

const views: EditorView[] = []

function installCodeMirrorDom(): void {
  const rect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    toJSON() {
      return {}
    },
  }
  Range.prototype.getBoundingClientRect = () => rect as DOMRect
  Range.prototype.getClientRects = () =>
    ({
      item: () => rect,
      length: 1,
      [Symbol.iterator]: function* () {
        yield rect
      },
    }) as unknown as DOMRectList
  document.elementFromPoint = () => null
}

function mount(body: string, extra: Extension[] = []): EditorView {
  const parent = document.createElement('div')
  document.body.append(parent)
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: body,
      selection: { anchor: body.length },
      extensions: [...documentEditorExtensions(), documentPreview(), ...extra],
    }),
  })
  views.push(view)
  return view
}

function place(view: EditorView, pos: number): void {
  view.dispatch({ selection: { anchor: pos } })
}

function drawn(view: EditorView): string {
  return [...view.dom.querySelectorAll('.cm-line')].map((line) => line.textContent ?? '').join('\n')
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(label)
  return value
}

beforeEach(installCodeMirrorDom)

afterEach(() => {
  for (const view of views) view.destroy()
  views.length = 0
  document.body.replaceChildren()
})

describe('document preview', () => {
  it('draws emphasis inside a heading off the cursor line', () => {
    const view = mount('## **River**\n\nAway.')
    const title = must(view.dom.querySelector('.cm-md-h2.cm-md-strong'), 'styled heading')
    expect(title.textContent).toBe('River')
    expect(drawn(view)).not.toContain('#')
    expect(drawn(view)).not.toContain('**')
  })

  it('draws a heading off the cursor line and shows the marks on it', () => {
    const view = mount('# River\n\nAway.')
    expect(must(view.dom.querySelector('.cm-md-h1'), 'heading').textContent).toBe('River')
    expect(drawn(view)).not.toContain('#')
    place(view, 0)
    expect(drawn(view)).toContain('# River')
  })

  it('draws strong emphasis off the cursor line and shows the marks on it', () => {
    const body = 'The **bank** is high.\n\nAway.'
    const view = mount(body)
    expect(must(view.dom.querySelector('.cm-md-strong'), 'strong').textContent).toBe('bank')
    expect(drawn(view)).not.toContain('**')
    place(view, body.indexOf('**'))
    expect(drawn(view)).toContain('**bank**')
  })

  it('draws emphasis off the cursor line and shows the marks on it', () => {
    const body = 'The bank is *high*.\n\nAway.'
    const view = mount(body)
    expect(must(view.dom.querySelector('.cm-md-em'), 'emphasis').textContent).toBe('high')
    expect(drawn(view)).not.toContain('*high*')
    place(view, body.indexOf('*'))
    expect(drawn(view)).toContain('*high*')
  })

  it('draws inline code off the cursor line and shows the marks on it', () => {
    const body = 'Use `cold` water.\n\nAway.'
    const view = mount(body)
    expect(must(view.dom.querySelector('.cm-md-code'), 'code').textContent).toBe('cold')
    expect(drawn(view)).not.toContain('`')
    place(view, body.indexOf('`'))
    expect(drawn(view)).toContain('`cold`')
  })

  it('draws a link as its label off the cursor line and shows the address on it', () => {
    const body = '[River](https://example.com/river)\n\nAway.'
    const view = mount(body)
    expect(must(view.dom.querySelector('.cm-md-link'), 'link').textContent).toBe('River')
    expect(drawn(view)).not.toContain('example.com')
    place(view, 0)
    expect(drawn(view)).toContain('https://example.com/river')
  })

  it('draws an image off the cursor line and shows the mark on it', () => {
    const src = 'data:image/svg+xml,abc'
    const body = `![Map](${src})\n\nAway.`
    const view = mount(body)
    const image = must(view.dom.querySelector('img.cm-md-image'), 'image')
    expect(image.getAttribute('src')).toBe(src)
    expect(image.getAttribute('alt')).toBe('Map')
    expect(drawn(view)).not.toContain('![')
    place(view, 0)
    expect(view.dom.querySelector('img.cm-md-image')).toBeNull()
    expect(drawn(view)).toContain(`![Map](${src})`)
  })

  it('draws an image through a signed media URL', () => {
    const body = `![Map](maru://media/${ID})\n\nAway.`
    const hidden = mount(body)
    expect(hidden.dom.querySelector('img')).toBeNull()
    expect(drawn(hidden)).toContain(`maru://media/${ID}`)
    const view = mount(body, [documentMediaSignature.of(SIGN)])
    const image = must(view.dom.querySelector('img.cm-md-image'), 'signed image')
    expect(image.getAttribute('src')).toBe(signedMediaUrl(ID, SIGN))
    place(view, 0)
    expect(view.dom.querySelector('img')).toBeNull()
    expect(drawn(view)).toContain(`maru://media/${ID}`)
  })

  it('draws a task box off the cursor line and shows the marks on it', () => {
    const body = '- [ ] Sample the bank\n\nAway.'
    const view = mount(body)
    const box = must(view.dom.querySelector('input.cm-md-task'), 'task')
    if (!(box instanceof HTMLInputElement)) throw new Error('task box')
    expect(box.checked).toBe(false)
    expect(drawn(view)).not.toContain('[ ]')
    place(view, 0)
    expect(view.dom.querySelector('input.cm-md-task')).toBeNull()
    expect(drawn(view)).toContain('- [ ] Sample the bank')
  })

  it('toggles a task after text is inserted above it', () => {
    const view = mount('- [ ] Sample the bank\n\nAway.')
    view.dispatch({
      changes: { from: 0, insert: 'Hi\n' },
      selection: { anchor: view.state.doc.length },
    })
    const box = must(view.dom.querySelector('input.cm-md-task'), 'task')
    if (!(box instanceof HTMLInputElement)) throw new Error('task box')
    box.click()
    expect(view.state.doc.toString()).toBe('Hi\n- [x] Sample the bank\n\nAway.')
  })

  it('checks a task box and syncs the mark to the other editor', () => {
    const doc = new Y.Doc()
    const undo = new Y.UndoManager(doc.getText('body'))
    const text = '- [ ] Sample the bank\n\nAway.'
    const leftHost = document.createElement('div')
    const rightHost = document.createElement('div')
    document.body.append(leftHost, rightHost)
    const left = mountDocumentEditor(leftHost, doc, undo)
    const right = mountDocumentEditor(rightHost, doc, undo)
    views.push(left, right)
    left.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: text.length } })
    const box = must(left.dom.querySelector('input.cm-md-task'), 'task')
    if (!(box instanceof HTMLInputElement)) throw new Error('task box')
    box.click()
    const checked = '- [x] Sample the bank\n\nAway.'
    expect(left.state.doc.toString()).toBe(checked)
    expect(right.state.doc.toString()).toBe(checked)
    undo.destroy()
    doc.destroy()
  })

  it('draws a horizontal rule off the cursor line and shows the marks on it', () => {
    const body = '---\n\nAway.'
    const view = mount(body)
    expect(view.dom.querySelector('.cm-md-hr')).toBeTruthy()
    place(view, 0)
    expect(view.dom.querySelector('.cm-md-hr')).toBeNull()
    expect(drawn(view)).toContain('---')
  })

  it('draws a quote off the cursor line and shows the marks on it', () => {
    const body = '> Quoted water.\n\nAway.'
    const view = mount(body)
    expect(view.dom.querySelector('.cm-md-quote')).toBeTruthy()
    expect(drawn(view)).toContain('Quoted water.')
    expect(drawn(view)).not.toContain('>')
    place(view, 0)
    expect(drawn(view)).toContain('> Quoted water.')
  })

  it('draws a callout from its marker off the cursor line and shows the marker on it', () => {
    const body = '> [!info] High water\n> Stay off the bank.\n\nAway.'
    const view = mount(body)
    expect(view.dom.querySelector('.cm-md-callout-info')).toBeTruthy()
    expect(drawn(view)).toContain('High water')
    expect(drawn(view)).toContain('Stay off the bank.')
    expect(drawn(view)).not.toContain('[!info]')
    expect(drawn(view)).not.toContain('>')
    expect(view.dom.textContent ?? '').not.toMatch(/\bInfo\b/)
    place(view, 0)
    expect(drawn(view)).toContain('> [!info] High water')
  })

  it('folds a details block off the cursor line and shows the tags on it', () => {
    const body = '<details>\n<summary>Samples</summary>\nFolded reading.\n</details>\n\nAway.'
    const view = mount(body)
    const block = must(view.dom.querySelector('details.cm-md-details'), 'details')
    expect(drawn(view)).not.toContain('<details>')
    expect(block.querySelector('summary')?.textContent).toBe('Samples')
    expect(block.querySelector('.cm-md-details-body')).toBeNull()
    block.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const open = must(view.dom.querySelector('details.cm-md-details'), 'open details')
    expect(open.querySelector('.cm-md-details-body')?.textContent).toBe('Folded reading.')
    expect(view.state.doc.toString()).toBe(body)
    open.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(view.dom.querySelector('.cm-md-details-body')).toBeNull()
    expect(view.state.doc.toString()).toBe(body)
    place(view, body.indexOf('<details>'))
    expect(view.dom.querySelector('details.cm-md-details')).toBeNull()
    expect(drawn(view)).toContain('<details>')
  })

  it('draws a table as a grid off the cursor line and shows the marks on it', () => {
    const body = '| Name | Value |\n| --- | --- |\n| River | high |\n\nAway.'
    const view = mount(body)
    const table = must(view.dom.querySelector('table.cm-md-table'), 'table')
    expect(table.querySelector('th')?.textContent).toBe('Name')
    expect([...table.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
      'River',
      'high',
    ])
    expect(drawn(view)).not.toContain('|')
    place(view, body.indexOf('| Name'))
    expect(view.dom.querySelector('table.cm-md-table')).toBeNull()
    expect(drawn(view)).toContain('| Name | Value |')
  })
})
