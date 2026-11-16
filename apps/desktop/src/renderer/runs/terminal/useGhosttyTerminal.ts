import { FitAddon, Ghostty, Terminal } from 'ghostty-web'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SCROLL_MAX_LINES } from '../../../shared/runs'
import { useTerminalAppearance, type TerminalAppearance } from './appearance'
import { BACK_TAB, keyAction, wheelLines } from './keys'
import { newLines } from './screen-reader'
import type { TerminalSession, TerminalTransport } from './transport'

const ANNOUNCE_DELAY_MS = 500
const SCROLL_FLUSH_MS = 50
const FIT_RETRY_MS = 60
const MAC = /Mac/.test(navigator.userAgent)
const NO_OUTPUT_NOTICE = '\x1b[2m(No terminal output was recorded.)\x1b[0m'
const HIDE_CURSOR = '\x1b[?25l'

function terminalOptions(appearance: TerminalAppearance) {
  return {
    fontSize: appearance.fontSize,
    fontFamily: appearance.fontFamily,
    theme: appearance.theme,
    // Live history lives in tmux; this buffer only covers the open view and
    // short read-only log tails streamed from disk.
    scrollback: 2_000,
    cursorBlink: !appearance.reducedMotion,
    smoothScrollDuration: appearance.reducedMotion ? 0 : 100,
  }
}

function visibleLines(term: Terminal): string[] {
  const buffer = term.buffer.active
  return Array.from(
    { length: term.rows },
    (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? '',
  )
}

export interface GhosttyTerminal {
  readonly mount: (element: HTMLDivElement | null) => void
  readonly session: TerminalSession
  readonly announcement: string
  readonly screenReader: boolean
  readonly background: string
  /** Sends input as if typed, then returns focus to the terminal. */
  send(data: string): void
  reconnect(): void
}

export function useGhosttyTerminal(
  transport: TerminalTransport,
  { screenReader }: { screenReader: boolean },
): GhosttyTerminal {
  const [container, mount] = useState<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const outputRef = useRef<(() => void) | null>(null)
  const [session, setSession] = useState<TerminalSession>({ kind: 'connecting' })
  const [announcement, setAnnouncement] = useState('')
  const [generation, setGeneration] = useState(0)
  const appearance = useTerminalAppearance()

  useEffect(() => {
    if (!container) return
    let disposed = false
    let attached = false
    const cleanups: (() => void)[] = []

    void (async () => {
      // One WASM instance per terminal: with a shared instance, freeing a
      // terminal that held wide or emoji cells made the next resize of any
      // other terminal stall for over ten seconds (ghostty-web 0.4.0).
      const ghostty = await Ghostty.load()
      if (disposed) return
      setSession({ kind: 'connecting' })
      const term = new Terminal({ ...terminalOptions(appearance), ghostty })
      const fit = new FitAddon()
      term.loadAddon(fit)
      const previous = document.activeElement
      term.open(container)
      // open() focuses the terminal. Keep focus where the user put it, so keys
      // reach a run only after the user chose to type into it.
      if (previous instanceof HTMLElement && previous !== document.body) previous.focus()
      fit.fit()
      cleanups.push(observeFit(container, fit))
      termRef.current = term
      cleanups.push(() => {
        termRef.current = null
        term.dispose()
      })
      cleanups.push(
        transport.onData((data) => {
          term.write(data)
          outputRef.current?.()
        }),
        transport.onStatus((status) => setSession({ kind: 'live', status })),
      )

      const result = await transport
        .attach(term.cols, term.rows)
        .catch((error: unknown) => ({ kind: 'error' as const, reason: String(error) }))
      if (disposed) {
        if (result.kind === 'live') transport.detach()
        return
      }

      if (result.kind === 'error') {
        setSession({ kind: 'error', reason: result.reason })
        return
      }
      if (result.kind === 'log') {
        term.options.disableStdin = true
        term.write((result.text || NO_OUTPUT_NOTICE) + HIDE_CURSOR)
        outputRef.current?.()
        setSession({ kind: 'log' })
        return
      }

      attached = true
      let scrollPending = 0
      let scrollTimer: ReturnType<typeof setTimeout> | undefined
      const flushScroll = () => {
        scrollTimer = undefined
        const lines = Math.trunc(scrollPending)
        scrollPending -= lines
        if (lines !== 0) {
          transport.scroll(Math.max(-SCROLL_MAX_LINES, Math.min(SCROLL_MAX_LINES, lines)))
        }
      }
      term.attachCustomKeyEventHandler((event) => {
        switch (keyAction(event, MAC)) {
          case 'back-tab':
            transport.input(BACK_TAB)
            return true
          case 'copy':
            if (term.hasSelection()) void transport.copy(term.getSelection())
            return true
          case 'paste':
            void transport.readClipboard().then((text) => text && term.paste(text))
            return true
          case null:
            return false
        }
      })
      term.attachCustomWheelEventHandler((event) => {
        scrollPending += wheelLines(event, term.rows)
        scrollTimer ??= setTimeout(flushScroll, SCROLL_FLUSH_MS)
        return true
      })
      const subscriptions = [
        term.onData((data) => transport.input(data)),
        term.onResize(({ cols, rows }) => transport.resize(cols, rows)),
      ]
      cleanups.push(() => {
        clearTimeout(scrollTimer)
        for (const subscription of subscriptions) subscription.dispose()
      })
      transport.resize(term.cols, term.rows)
      setSession({ kind: 'live', status: 'connected' })
    })().catch((error: unknown) => setSession({ kind: 'error', reason: String(error) }))

    return () => {
      disposed = true
      if (attached) transport.detach()
      for (const cleanup of cleanups.reverse()) cleanup()
    }
  }, [container, transport, appearance, generation])

  useEffect(() => {
    if (!screenReader) return
    let previous: string[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const announce = () => {
      timer = undefined
      const term = termRef.current
      if (!term) return
      const lines = visibleLines(term)
      setAnnouncement(newLines(previous, lines).join('\n'))
      previous = lines
    }
    outputRef.current = () => {
      timer ??= setTimeout(announce, ANNOUNCE_DELAY_MS)
    }
    outputRef.current()
    return () => {
      clearTimeout(timer)
      outputRef.current = null
      setAnnouncement('')
    }
  }, [screenReader])

  const send = useCallback(
    (data: string) => {
      transport.input(data)
      termRef.current?.focus()
    },
    [transport],
  )
  const reconnect = useCallback(() => setGeneration((n) => n + 1), [])

  const background = appearance.theme.background ?? ''
  return { mount, session, announcement, screenReader, background, send, reconnect }
}

/**
 * FitAddon.observeResize drops a resize that lands in the 50 ms after a fit,
 * which left the grid taller than its box once the toolbar wrapped. Fitting
 * again after that window catches the final layout.
 */
function observeFit(element: HTMLElement, fit: FitAddon): () => void {
  let frame = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    frame = 0
    fit.fit()
    clearTimeout(retry)
    retry = setTimeout(() => fit.fit(), FIT_RETRY_MS)
  }
  const observer = new ResizeObserver(() => {
    frame ||= requestAnimationFrame(run)
  })
  observer.observe(element)
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(retry)
  }
}
