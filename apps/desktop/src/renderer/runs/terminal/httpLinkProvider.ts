import type { ILink, ILinkProvider, Terminal } from 'ghostty-web'
import { detectHttpUrlsInLine } from '../../links/httpLink'
import { openLinkFromGesture } from '../../links/openLink'

type LinkDetectorLike = {
  providers: ILinkProvider[]
  invalidateCache(): void
}

/** Runtime fields ghostty keeps private on Terminal; read only through this view. */
type TerminalHost = {
  linkDetector?: LinkDetectorLike
  element?: HTMLElement
  canvas?: HTMLCanvasElement
  renderer?: { charWidth: number; charHeight: number }
  rows: number
  cols: number
  viewportY: number
  getScrollbackLength(): number
}

function asHost(term: Terminal): TerminalHost {
  return term as unknown as TerminalHost
}

function lineToText(term: Terminal, y: number): string {
  const line = term.buffer.active.getLine(y)
  if (!line) return ''
  const chars: string[] = []
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x)
    if (!cell) {
      chars.push(' ')
      continue
    }
    const code = cell.getCodepoint()
    chars.push(code === 0 || code < 32 ? ' ' : String.fromCodePoint(code))
  }
  return chars.join('')
}

/**
 * Detect http(s) URLs on a buffer row (spec 0013: our own detection).
 * Activation: ⌘/Ctrl-click → browser pane, ⇧-click → Aside.
 */
export class HttpUrlLinkProvider implements ILinkProvider {
  constructor(private readonly terminal: Terminal) {}

  provideLinks(y: number, callback: (links: ILink[] | undefined) => void): void {
    const text = lineToText(this.terminal, y)
    const found = detectHttpUrlsInLine(text)
    if (found.length === 0) {
      callback(undefined)
      return
    }
    callback(
      found.map((item) => ({
        text: item.url,
        range: {
          start: { x: item.start, y },
          end: { x: item.end, y },
        },
        activate: (event: MouseEvent) => {
          openLinkFromGesture(item.url, event, 'terminal')
        },
      })),
    )
  }
}

function bufferRowFromClientY(term: TerminalHost, clientY: number): number | null {
  const canvas = term.canvas ?? term.element?.querySelector('canvas')
  const renderer = term.renderer
  if (!canvas || !renderer?.charHeight) return null
  const rect = canvas.getBoundingClientRect()
  const row = Math.floor((clientY - rect.top) / renderer.charHeight)
  if (row < 0 || row >= term.rows) return null
  const scrollback = term.getScrollbackLength()
  const viewportY = term.viewportY
  const clipped = Math.max(0, Math.floor(viewportY))
  if (clipped > 0) {
    if (row < clipped) return scrollback - clipped + row
    return scrollback + (row - clipped)
  }
  return scrollback + row
}

function bufferColFromClientX(term: TerminalHost, clientX: number): number | null {
  const canvas = term.canvas ?? term.element?.querySelector('canvas')
  const renderer = term.renderer
  if (!canvas || !renderer?.charWidth) return null
  const rect = canvas.getBoundingClientRect()
  const col = Math.floor((clientX - rect.left) / renderer.charWidth)
  if (col < 0 || col >= term.cols) return null
  return col
}

export type TerminalLinkMenuRequest = {
  readonly url: string
  readonly x: number
  readonly y: number
}

/**
 * Replace ghostty's stock link providers with http(s)-only detection and
 * wire a context-menu callback. Returns a dispose function.
 */
export function installTerminalHttpLinks(
  term: Terminal,
  onMenu: (request: TerminalLinkMenuRequest) => void,
): () => void {
  const host = asHost(term)
  const detector = host.linkDetector
  if (detector) {
    // Spec 0013: detect in our own code. Drop OSC8 / UrlRegex stock providers
    // so ⌘-click never falls through to window.open → system browser.
    detector.providers.length = 0
    detector.invalidateCache()
  }
  term.registerLinkProvider(new HttpUrlLinkProvider(term))

  const element = host.element
  if (!element) {
    return () => undefined
  }

  const onContextMenu = (event: MouseEvent) => {
    const col = bufferColFromClientX(host, event.clientX)
    const row = bufferRowFromClientY(host, event.clientY)
    if (col == null || row == null) return
    const hit = detectHttpUrlsInLine(lineToText(term, row)).find(
      (item) => col >= item.start && col <= item.end,
    )
    if (!hit) return
    event.preventDefault()
    onMenu({ url: hit.url, x: event.clientX, y: event.clientY })
  }

  element.addEventListener('contextmenu', onContextMenu)
  return () => {
    element.removeEventListener('contextmenu', onContextMenu)
  }
}
