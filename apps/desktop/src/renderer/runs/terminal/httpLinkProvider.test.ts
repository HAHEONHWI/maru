/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest'
import type { ILink, Terminal } from 'ghostty-web'
import { HttpUrlLinkProvider } from './httpLinkProvider'

function fakeTerminal(line: string): Terminal {
  const cells = Array.from(line, (ch) => ({
    getCodepoint: () => ch.codePointAt(0) ?? 32,
  }))
  return {
    buffer: {
      active: {
        getLine: () => ({
          length: cells.length,
          getCell: (x: number) => cells[x],
        }),
      },
    },
  } as unknown as Terminal
}

describe('HttpUrlLinkProvider', () => {
  it('provides http(s) links on a row', () => {
    const provider = new HttpUrlLinkProvider(fakeTerminal('open https://example.com/pr/1 now'))
    let links: ILink[] | undefined
    provider.provideLinks(0, (result) => {
      links = result
    })
    expect(links).toHaveLength(1)
    expect(links?.[0]?.text).toBe('https://example.com/pr/1')
    expect(links?.[0]?.range).toEqual({
      start: { x: 5, y: 0 },
      end: { x: 28, y: 0 },
    })
  })

  it('activates pane on ⌘-click and Aside on shift-click', () => {
    const openExternal = vi.fn(async () => true)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { browser: { openExternal } },
    })
    const provider = new HttpUrlLinkProvider(fakeTerminal('https://example.com/'))
    let links: ILink[] | undefined
    provider.provideLinks(0, (result) => {
      links = result
    })
    const link = links?.[0]
    expect(link).toBeTruthy()
    if (!link) throw new Error('expected link')

    link.activate({
      shiftKey: false,
      metaKey: false,
      ctrlKey: false,
    } as MouseEvent)
    expect(openExternal).not.toHaveBeenCalled()

    link.activate({
      shiftKey: true,
      metaKey: false,
      ctrlKey: false,
    } as MouseEvent)
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')

    Reflect.deleteProperty(window, 'maru')
  })

  it('ignores lines without http(s) URLs', () => {
    const provider = new HttpUrlLinkProvider(fakeTerminal('mailto:test@example.com'))
    let links: ILink[] | undefined = []
    provider.provideLinks(0, (result) => {
      links = result
    })
    expect(links).toBeUndefined()
  })
})
