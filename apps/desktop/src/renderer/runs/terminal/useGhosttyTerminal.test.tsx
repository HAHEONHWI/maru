// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalTransport } from './transport'
import { useGhosttyTerminal } from './useGhosttyTerminal'
import { TerminalZoomContext } from './zoomContext'

let keyHandler: ((event: KeyboardEvent) => boolean) | null = null
const openSpy = vi.fn()
const optionsSpy = vi.fn()
const attachKeyHandlerSpy = vi.fn((fn: (event: KeyboardEvent) => boolean) => {
  keyHandler = fn
})

vi.mock('ghostty-web', () => ({
  Ghostty: { load: async () => ({}) },
  FitAddon: class {
    fit() {}
  },
  Terminal: class {
    constructor(options: unknown) {
      optionsSpy(options)
    }
    cols = 80
    rows = 24
    options = { disableStdin: false }
    buffer = { active: { viewportY: 0, length: 0, getLine: () => null } }
    loadAddon() {}
    open(container: HTMLElement) {
      openSpy(container)
    }
    attachCustomKeyEventHandler(fn: (event: KeyboardEvent) => boolean) {
      attachKeyHandlerSpy(fn)
    }
    attachCustomWheelEventHandler() {}
    onData() {
      return { dispose: () => undefined }
    }
    onResize() {
      return { dispose: () => undefined }
    }
    write() {}
    dispose() {}
    getScrollbackLength() {
      return 0
    }
    scrollToLine() {}
    select() {}
    clearSelection() {}
    focus() {}
  },
}))

vi.mock('./httpLinkProvider', () => ({
  installTerminalHttpLinks: () => () => undefined,
}))

const APPEARANCE = {
  fontSize: 13,
  fontFamily: 'monospace',
  theme: { background: '#171717' },
  reducedMotion: true,
}

vi.mock('./appearance', () => ({
  useTerminalAppearance: () => APPEARANCE,
}))

function Screen({ mount }: { mount: (el: HTMLDivElement | null) => void }) {
  return <div ref={mount} />
}

function Host({ transport }: { transport: TerminalTransport }) {
  const { mount } = useGhosttyTerminal(transport, { screenReader: false })
  return <Screen mount={mount} />
}

function makeTransport(attach: TerminalTransport['attach']): TerminalTransport {
  return {
    attach,
    detach: vi.fn(),
    input: vi.fn(),
    resize: vi.fn(),
    scroll: vi.fn(),
    onData: () => () => undefined,
    onStatus: () => () => undefined,
    copy: vi.fn(),
    readClipboard: async () => '',
  }
}

beforeEach(() => {
  keyHandler = null
  openSpy.mockClear()
  optionsSpy.mockClear()
  attachKeyHandlerSpy.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (window as { maru?: unknown }).maru
})

describe('useGhosttyTerminal app shortcut deferral', () => {
  it('defers Cmd+W on macOS while attach is pending and after attach errors', async () => {
    ;(window as unknown as { maru: unknown }).maru = { platform: 'darwin' }
    let resolveAttach!: (value: { kind: 'error'; reason: string }) => void
    const pending = new Promise<{ kind: 'error'; reason: string }>((resolve) => {
      resolveAttach = resolve
    })
    render(<Host transport={makeTransport(() => pending)} />)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(openSpy).toHaveBeenCalledTimes(1)
    expect(keyHandler).not.toBeNull()
    expect(
      keyHandler?.(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', metaKey: true })),
    ).toBe(true)

    await act(async () => {
      resolveAttach({ kind: 'error', reason: 'failed' })
      await pending
    })
    expect(
      keyHandler?.(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', metaKey: true })),
    ).toBe(true)
    expect(
      keyHandler?.(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', metaKey: true })),
    ).toBe(true)
  })

  it('defers Ctrl+Shift+W on Linux when attach fails', async () => {
    ;(window as unknown as { maru: unknown }).maru = { platform: 'linux' }
    render(<Host transport={makeTransport(async () => ({ kind: 'error', reason: 'failed' }))} />)

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(keyHandler).not.toBeNull()
    expect(
      keyHandler?.(
        new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(true)
    expect(
      keyHandler?.(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true })),
    ).toBe(false)
  })
})

describe('useGhosttyTerminal zoom', () => {
  it("scales the font size by the pane's zoom and lets the zoom keys reach the app", async () => {
    render(
      <TerminalZoomContext.Provider value={1.5}>
        <Host transport={makeTransport(async () => ({ kind: 'error', reason: 'failed' }))} />
      </TerminalZoomContext.Provider>,
    )
    await vi.waitFor(() => expect(optionsSpy).toHaveBeenCalled())
    expect(optionsSpy.mock.calls.at(-1)?.[0]).toMatchObject({ fontSize: 19.5 })

    await vi.waitFor(() => expect(keyHandler).not.toBeNull())
    const zoomOut = new KeyboardEvent('keydown', {
      key: '-',
      code: 'Minus',
      ctrlKey: true,
      shiftKey: true,
    })
    expect(keyHandler?.(zoomOut)).toBe(true)
  })
})
