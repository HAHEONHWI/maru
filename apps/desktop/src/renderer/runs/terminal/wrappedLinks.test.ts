/// <reference types="node" />
/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Ghostty, Terminal, type ILink } from 'ghostty-web'
import { HttpUrlLinkProvider } from './httpLinkProvider'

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

function linksOn(provider: HttpUrlLinkProvider, y: number): ILink[] {
  let links: ILink[] | undefined
  provider.provideLinks(y, (result) => {
    links = result
  })
  return links ?? []
}

const OAUTH =
  'https://auth.example.com/oauth/authorize?client_id=abc&redirect_uri=http%3A%2F%2Flocalhost%3A1455&state=xyz123'

describe('terminal links over soft-wrapped rows', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'maru')
  })

  it('finds the whole URL from every row it wraps over', async () => {
    const term = await engineTerminal(40, 10, `Open: ${OAUTH}.\r\nwaiting\r\n`)
    const provider = new HttpUrlLinkProvider(term)
    for (const y of [0, 1, 2, 3]) {
      expect(linksOn(provider, y).map((link) => link.text)).toEqual([OAUTH])
      expect(linksOn(provider, y)[0]?.range).toEqual({
        start: { x: 6, y: 0 },
        end: { x: 6 + OAUTH.length - 1 - 3 * 40, y: 3 },
      })
    }
    expect(linksOn(provider, 4)).toEqual([])
  })

  it('opens the whole wrapped URL in the default browser on ⌘-click', async () => {
    const openExternal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { browser: { openExternal } },
    })
    const term = await engineTerminal(40, 10, `Open: ${OAUTH}\r\n`)
    const link = linksOn(new HttpUrlLinkProvider(term), 2)[0]
    link?.activate({ metaKey: true, ctrlKey: false, shiftKey: false } as MouseEvent)
    expect(openExternal).toHaveBeenCalledWith(OAUTH)
  })
})
