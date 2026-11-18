import type { FitAddon, Terminal } from 'ghostty-web'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TERMINAL_SCROLLBACK_LINES, type PaneActivity } from '../../../shared/pane-activity'
import { SCROLL_MAX_LINES } from '../../../shared/runs'
import type { LinkMenuAnchor } from '../../links/LinkMenu'
import { useTerminalAppearance, type TerminalAppearance } from './appearance'
import {
  findMatches,
  findStatus,
  stepMatch,
  viewportRowForLine,
  viewportYForLine,
  type FindMatch,
} from './find'
import { installTerminalHttpLinks, type TerminalLinkMenuRequest } from './httpLinkProvider'
import { copyTerminalSelection, pasteTerminalText, textFromPasteEvent } from './clipboardActions'
import { terminalDefersToApp } from '../../appShortcuts'
import { BACK_TAB, keyAction, wheelLines } from './keys'
import { newLines } from './screen-reader'
import type { TerminalSession, TerminalTransport } from './transport'
import { TerminalWriteGate } from './writeGate'

const PLATFORM = /Mac/.test(navigator.userAgent) ? 'darwin' : 'linux'

const ANNOUNCE_DELAY_MS = 500
const SCROLL_FLUSH_MS = 50
const FIT_RETRY_MS = 60
const MAC = /Mac/.test(navigator.userAgent)
const NO_OUTPUT_NOTICE = '\x1b[2m(No terminal output was recorded.)\x1b[0m'
const HIDE_CURSOR = '\x1b[?25l'

function terminalOptions(appearance: TerminalAppearance, activity: PaneActivity) {
  return {
    fontSize: appearance.fontSize,
    fontFamily: appearance.fontFamily,
    theme: appearance.theme,
    // Live history lives in tmux; this buffer only covers the open view and
    // short read-only log tails streamed from disk. Hidden panes keep a short
    // cap so many open panes stay lean (#123).
    scrollback: TERMINAL_SCROLLBACK_LINES[activity],
    cursorBlink: activity === 'foreground' && !appearance.reducedMotion,
    smoothScrollDuration: appearance.reducedMotion || activity !== 'foreground' ? 0 : 100,
  }
}

function visibleLines(term: Terminal): string[] {
  const buffer = term.buffer.active
  return Array.from(
    { length: term.rows },
    (_, y) => buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? '',
  )
}

/** Every line in the active buffer, oldest scrollback first. */
function bufferLines(term: Terminal): string[] {
  const buffer = term.buffer.active
  return Array.from(
    { length: buffer.length },
    (_, y) => buffer.getLine(y)?.translateToString(true) ?? '',
  )
}

function revealMatch(term: Terminal, match: FindMatch): void {
  const scrollback = term.getScrollbackLength()
  const viewportY = viewportYForLine(scrollback, match.line)
  term.scrollToLine(viewportY)
  const row = viewportRowForLine(scrollback, term.rows, match.line, viewportY)
  term.select(match.column, row, match.length)
}

export interface TerminalFind {
  readonly open: boolean
  readonly query: string
  readonly status: string
  openFind(): void
  closeFind(): void
  setQuery(query: string): void
  findNext(): void
  findPrevious(): void
}

export interface TerminalLinkMenu {
  readonly url: string
  readonly anchor: LinkMenuAnchor
  close(): void
}

export interface GhosttyTerminal {
  readonly mount: (element: HTMLDivElement | null) => void
  readonly session: TerminalSession
  readonly announcement: string
  readonly screenReader: boolean
  readonly background: string
  readonly find: TerminalFind
  readonly linkMenu: TerminalLinkMenu | null
  /** Sends input as if typed, then returns focus to the terminal. */
  send(data: string): void
  reconnect(): void
}

export function useGhosttyTerminal(
  transport: TerminalTransport,
  { screenReader, activity = 'foreground' }: { screenReader: boolean; activity?: PaneActivity },
): GhosttyTerminal {
  const [container, mount] = useState<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const gateRef = useRef<TerminalWriteGate | null>(null)
  const outputRef = useRef<(() => void) | null>(null)
  const activityRef = useRef(activity)
  const [session, setSession] = useState<TerminalSession>({ kind: 'connecting' })
  const [outputAnnouncement, setOutputAnnouncement] = useState('')
  const [generation, setGeneration] = useState(0)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [matches, setMatches] = useState<readonly FindMatch[]>([])
  const [activeIndex, setActiveIndex] = useState(-1)
  const [linkMenuRequest, setLinkMenuRequest] = useState<TerminalLinkMenuRequest | null>(null)
  const appearance = useTerminalAppearance()

  const openFind = useCallback(() => setFindOpen(true), [])
  const closeLinkMenu = useCallback(() => setLinkMenuRequest(null), [])

  useEffect(() => {
    activityRef.current = activity
    gateRef.current?.setActivity(activity)
  }, [activity])

  useEffect(() => {
    if (!container) return
    let disposed = false
    let attached = false
    const cleanups: (() => void)[] = []

    void (async () => {
      // One WASM instance per terminal: with a shared instance, freeing a
      // terminal that held wide or emoji cells made the next resize of any
      // other terminal stall for over ten seconds (ghostty-web 0.4.0).
      // Loaded with the first terminal: ghostty-web carries its WASM inline (about 630 kB), which
      // the chat does not need to start.
      const { FitAddon, Ghostty, Terminal } = await import('ghostty-web')
      const ghostty = await Ghostty.load()
      if (disposed) return
      setSession({ kind: 'connecting' })
      const term = new Terminal({
        ...terminalOptions(appearance, activityRef.current),
        ghostty,
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      const previous = document.activeElement
      term.open(container)
      // open() focuses the terminal. Keep focus where the user put it, so keys
      // reach a run only after the user chose to type into it.
      if (previous instanceof HTMLElement && previous !== document.body) previous.focus()
      fit.fit()
      cleanups.push(observeFit(container, fit, () => activityRef.current !== 'suspended'))
      cleanups.push(
        installTerminalHttpLinks(term, MAC, (request) => {
          setLinkMenuRequest(request)
        }),
      )
      termRef.current = term
      const gate = new TerminalWriteGate({
        write: (data) => {
          term.write(data)
          outputRef.current?.()
        },
        resync: () => setGeneration((n) => n + 1),
      })
      gate.setActivity(activityRef.current)
      gateRef.current = gate
      cleanups.push(() => {
        gate.dispose()
        if (gateRef.current === gate) gateRef.current = null
        termRef.current = null
        term.dispose()
      })
      cleanups.push(
        transport.onData((data) => {
          gate.push(data)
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
        // Find still works on the written buffer; keep Ctrl/Cmd+F out of stdin.
        // App chords (⌘T, …) must bubble to window handlers.
        term.attachCustomKeyEventHandler((event) => {
          if (keyAction(event, MAC) === 'find') {
            setFindOpen(true)
            return true
          }
          return terminalDefersToApp(event, PLATFORM)
        })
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
          case 'find':
            setFindOpen(true)
            return true
          case 'back-tab':
            transport.input(BACK_TAB)
            return true
          case 'copy':
            // Only consume when there is a selection; otherwise let Cmd+C fall through.
            return copyTerminalSelection(term, (text) => transport.copy(text))
          case 'paste':
            void transport.readClipboard().then((text) => pasteTerminalText(term, text))
            return true
          case null:
            // Return true so ghostty preventDefaults without stopPropagation;
            // window listeners then run the app shortcut (⌘T → new pane, …).
            return terminalDefersToApp(event, PLATFORM)
        }
      })
      // Edit menu Paste and OS context-menu Paste deliver a paste event. ghostty's
      // InputHandler path skips bracketed paste; capture and use term.paste instead.
      const onPaste = (event: ClipboardEvent) => {
        const text = textFromPasteEvent(event)
        if (!text) return
        event.preventDefault()
        event.stopPropagation()
        pasteTerminalText(term, text)
      }
      container.addEventListener('paste', onPaste, true)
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
        container.removeEventListener('paste', onPaste, true)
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
    if (!screenReader || findOpen) {
      outputRef.current = null
      return
    }
    let previous: string[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const announce = () => {
      timer = undefined
      const term = termRef.current
      if (!term) return
      const lines = visibleLines(term)
      setOutputAnnouncement(newLines(previous, lines).join('\n'))
      previous = lines
    }
    outputRef.current = () => {
      timer ??= setTimeout(announce, ANNOUNCE_DELAY_MS)
    }
    outputRef.current()
    return () => {
      clearTimeout(timer)
      outputRef.current = null
      setOutputAnnouncement('')
    }
  }, [screenReader, findOpen])

  const applyMatches = useCallback((query: string, prefer: 'first' | 'next' | 'previous') => {
    const term = termRef.current
    const nextMatches = term ? findMatches(bufferLines(term), query) : []
    setMatches(nextMatches)
    setActiveIndex((current) => {
      if (nextMatches.length === 0) {
        term?.clearSelection()
        return -1
      }
      const index =
        prefer === 'first' ? 0 : stepMatch(nextMatches.length, current, prefer === 'next' ? 1 : -1)
      const match = nextMatches[index]
      if (term && match) revealMatch(term, match)
      return index
    })
  }, [])

  const setQuery = useCallback(
    (query: string) => {
      setFindQuery(query)
      applyMatches(query, 'first')
    },
    [applyMatches],
  )

  const findNext = useCallback(() => applyMatches(findQuery, 'next'), [applyMatches, findQuery])
  const findPrevious = useCallback(
    () => applyMatches(findQuery, 'previous'),
    [applyMatches, findQuery],
  )

  const closeFind = useCallback(() => {
    setFindOpen(false)
    setFindQuery('')
    setMatches([])
    setActiveIndex(-1)
    termRef.current?.clearSelection()
    termRef.current?.focus()
  }, [])

  const send = useCallback(
    (data: string) => {
      transport.input(data)
      termRef.current?.focus()
    },
    [transport],
  )
  const reconnect = useCallback(() => setGeneration((n) => n + 1), [])

  const background = appearance.theme.background ?? ''
  const findResult = findStatus(matches.length, activeIndex, findQuery)
  const announcement = screenReader && findOpen ? findResult.announcement : outputAnnouncement
  const find: TerminalFind = {
    open: findOpen,
    query: findQuery,
    status: findResult.label,
    openFind,
    closeFind,
    setQuery,
    findNext,
    findPrevious,
  }
  const linkMenu: TerminalLinkMenu | null = linkMenuRequest
    ? {
        url: linkMenuRequest.url,
        anchor: { x: linkMenuRequest.x, y: linkMenuRequest.y },
        close: closeLinkMenu,
      }
    : null
  return {
    mount,
    session,
    announcement,
    screenReader,
    background,
    find,
    linkMenu,
    send,
    reconnect,
  }
}

/**
 * FitAddon.observeResize drops a resize that lands in the 50 ms after a fit,
 * which left the grid taller than its box once the toolbar wrapped. Fitting
 * again after that window catches the final layout. Suspended panes skip fits
 * so hidden terminals do not keep layout work alive (#123).
 */
function observeFit(
  element: HTMLElement,
  fit: FitAddon,
  shouldFit: () => boolean = () => true,
): () => void {
  let frame = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  const run = () => {
    frame = 0
    if (!shouldFit()) return
    fit.fit()
    clearTimeout(retry)
    retry = setTimeout(() => {
      if (shouldFit()) fit.fit()
    }, FIT_RETRY_MS)
  }
  const observer = new ResizeObserver(() => {
    if (!shouldFit()) return
    frame ||= requestAnimationFrame(run)
  })
  observer.observe(element)
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(retry)
  }
}
