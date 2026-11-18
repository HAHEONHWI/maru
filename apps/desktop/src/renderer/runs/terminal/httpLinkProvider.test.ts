/// <reference types="node" />
/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Ghostty, Terminal, type ILink, type ILinkProvider } from 'ghostty-web'
import { HttpUrlLinkProvider, terminalUrlsAt } from './httpLinkProvider'

const wasm = readFileSync(createRequire(import.meta.url).resolve('ghostty-web/ghostty-vt.wasm'))

/** A real Terminal whose buffer is the WASM engine's, without a canvas. */
async function engineTerminal(cols: number, rows: number, output: string): Promise<Terminal> {
  const { instance } = await WebAssembly.instantiate(wasm, { env: { log: () => undefined } })
  const ghostty = new Ghostty(instance)
  const term = new Terminal({ ghostty, cols, rows })
  const wasmTerm = ghostty.createTerminal(cols, rows)
  wasmTerm.write(new TextEncoder().encode(output))
  Object.assign(term, { wasmTerm })
  return term
}

function linksOn(provider: ILinkProvider, y: number): ILink[] {
  let links: ILink[] | undefined
  provider.provideLinks(y, (result) => {
    links = result
  })
  return links ?? []
}

const held = () => true
const CMD = { metaKey: true, ctrlKey: false, shiftKey: false } as MouseEvent
const CTRL = { metaKey: false, ctrlKey: true, shiftKey: false } as MouseEvent
const PLAIN = { metaKey: false, ctrlKey: false, shiftKey: false } as MouseEvent

const OAUTH =
  'https://auth.example.com/oauth/authorize?client_id=abc&redirect_uri=http%3A%2F%2Flocalhost%3A1455&state=xyz123'
const OAUTH_LAST_INDEX = 'Open: '.length + OAUTH.length - 1
const OAUTH_ROWS_40 = {
  start: { x: 6, y: 0 },
  end: { x: OAUTH_LAST_INDEX % 40, y: Math.floor(OAUTH_LAST_INDEX / 40) },
}

describe('terminal links', () => {
  const openExternal = vi.fn(async () => true)

  beforeEach(() => {
    openExternal.mockClear()
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { browser: { openExternal } },
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'maru')
  })

  it('finds a URL on a single row', async () => {
    const term = await engineTerminal(80, 5, 'open https://example.com/pr/1 now')
    expect(terminalUrlsAt(term, 0)).toEqual([
      { url: 'https://example.com/pr/1', range: { start: { x: 5, y: 0 }, end: { x: 28, y: 0 } } },
    ])
  })

  it('finds the whole soft-wrapped URL from every row it covers, without trailing punctuation', async () => {
    const term = await engineTerminal(40, 10, `Open: ${OAUTH}.\r\nwaiting\r\n`)
    const provider = new HttpUrlLinkProvider(term, true, held)
    for (const y of [0, 1, 2]) {
      const links = linksOn(provider, y)
      expect(links.map((link) => link.text)).toEqual([OAUTH])
      expect(links[0]?.range).toEqual(OAUTH_ROWS_40)
    }
    expect(OAUTH_ROWS_40.end.y).toBe(2)
    expect(linksOn(provider, 3)).toEqual([])
  })

  it('keeps hard line breaks as separate lines', async () => {
    const term = await engineTerminal(40, 5, 'see https://example.com/a\r\nnext-part\r\n')
    expect(terminalUrlsAt(term, 0).map((found) => found.url)).toEqual(['https://example.com/a'])
    expect(terminalUrlsAt(term, 1)).toEqual([])
  })

  it('still joins a wrapped URL after it scrolls into scrollback', async () => {
    const term = await engineTerminal(40, 4, `Open: ${OAUTH}\r\n${'\r\n'.repeat(8)}`)
    expect(term.buffer.active.getLine(2)?.isWrapped).toBe(false)
    expect(terminalUrlsAt(term, 2)).toEqual([{ url: OAUTH, range: OAUTH_ROWS_40 }])
  })

  it('opens the whole wrapped URL in the default browser on ⌘-click (macOS)', async () => {
    const term = await engineTerminal(40, 10, `Open: ${OAUTH}\r\n`)
    const link = linksOn(new HttpUrlLinkProvider(term, true, held), 2)[0]
    link?.activate(PLAIN)
    link?.activate(CTRL)
    expect(openExternal).not.toHaveBeenCalled()
    link?.activate(CMD)
    expect(openExternal).toHaveBeenCalledWith(OAUTH)
  })

  it('opens on Ctrl-click off macOS', async () => {
    const term = await engineTerminal(80, 5, 'https://example.com/')
    const link = linksOn(new HttpUrlLinkProvider(term, false, held), 0)[0]
    link?.activate(CMD)
    expect(openExternal).not.toHaveBeenCalled()
    link?.activate(CTRL)
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
  })

  it('offers no links until the modifier is held, so a plain hover shows no underline', async () => {
    const term = await engineTerminal(80, 5, 'https://example.com/')
    let modifier = false
    const provider = new HttpUrlLinkProvider(term, true, () => modifier)
    expect(linksOn(provider, 0)).toEqual([])
    modifier = true
    expect(linksOn(provider, 0)).toHaveLength(1)
  })

  it('does not detect non-http text as a link', async () => {
    const term = await engineTerminal(80, 5, 'mailto:test@example.com file:///etc/hosts')
    expect(terminalUrlsAt(term, 0)).toEqual([])
  })
})
