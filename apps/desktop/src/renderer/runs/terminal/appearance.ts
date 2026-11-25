import type { ITheme } from 'ghostty-web'
import { useSyncExternalStore } from 'react'

type Palette = Required<
  Pick<
    ITheme,
    | 'black'
    | 'red'
    | 'green'
    | 'yellow'
    | 'blue'
    | 'magenta'
    | 'cyan'
    | 'white'
    | 'brightBlack'
    | 'brightRed'
    | 'brightGreen'
    | 'brightYellow'
    | 'brightBlue'
    | 'brightMagenta'
    | 'brightCyan'
    | 'brightWhite'
  >
>

const DARK_ANSI: Palette = {
  black: '#2e2e2e',
  red: '#ef6461',
  green: '#3fbf7f',
  yellow: '#e9a23b',
  blue: '#4c8dff',
  magenta: '#c792ea',
  cyan: '#89ddff',
  white: '#d4d4d4',
  brightBlack: '#6a6a6a',
  brightRed: '#ff8a80',
  brightGreen: '#6fdc9f',
  brightYellow: '#ffcb6b',
  brightBlue: '#82aaff',
  brightMagenta: '#ddb6f2',
  brightCyan: '#b2ebff',
  brightWhite: '#ffffff',
}

const LIGHT_ANSI: Palette = {
  black: '#171717',
  red: '#c9302c',
  green: '#1a7f52',
  yellow: '#956200',
  blue: '#2457c5',
  magenta: '#8b3fc4',
  cyan: '#0a7a8a',
  white: '#6b6b6b',
  brightBlack: '#8a8a8a',
  brightRed: '#d9433f',
  brightGreen: '#1f9d61',
  brightYellow: '#b4570d',
  brightBlue: '#3a6fd8',
  brightMagenta: '#a052d6',
  brightCyan: '#0f8fa1',
  brightWhite: '#3b3b3b',
}

const MONO_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace"
const KOREAN_FONTS = "'D2Coding', 'Noto Sans Mono CJK KR', 'Apple SD Gothic Neo'"
const FONT_SIZE_FALLBACK = 13

export interface TerminalAppearance {
  readonly theme: ITheme
  readonly fontFamily: string
  readonly fontSize: number
  readonly reducedMotion: boolean
}

type Rgb = readonly [number, number, number]

let probe: CanvasRenderingContext2D | null = null

/** Any CSS color as sRGB, composited over `under` (ghostty-web takes only hex). */
function toRgb(color: string, under: string): Rgb {
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!probe) return [0, 0, 0]
  probe.clearRect(0, 0, 1, 1)
  probe.fillStyle = under
  probe.fillRect(0, 0, 1, 1)
  probe.fillStyle = color
  probe.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

const hex = (rgb: Rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
const mix = ([r1, g1, b1]: Rgb, [r2, g2, b2]: Rgb, t: number): Rgb => [
  r1 * t + r2 * (1 - t),
  g1 * t + g2 * (1 - t),
  b1 * t + b2 * (1 - t),
]
const luminance = ([r, g, b]: Rgb) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/** Puts the Korean fallbacks ahead of a trailing generic family, which would end the search. */
function withKoreanFallbacks(family: string): string {
  const generic = /,\s*(monospace|sans-serif|serif)\s*$/.exec(family)
  return generic
    ? `${family.slice(0, generic.index)}, ${KOREAN_FONTS}, ${generic[1]}`
    : `${family}, ${KOREAN_FONTS}`
}

function readAppearance(): TerminalAppearance {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string) => {
    const value = style.getPropertyValue(name).trim()
    return value && CSS.supports('color', value) ? value : null
  }
  const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches
  const backgroundRgb = toRgb(
    token('--bg-chrome') ??
      token('--bg-pane') ??
      token('--bg') ??
      (prefersDark ? '#161616' : '#ffffff'),
    prefersDark ? '#000000' : '#ffffff',
  )
  const background = hex(backgroundRgb)
  const dark = luminance(backgroundRgb) < 0.5
  const accentRgb = toRgb(token('--accent') ?? '#4c8dff', background)
  const fontSize = Number.parseFloat(style.getPropertyValue('--text-md'))
  return {
    theme: {
      ...(dark ? DARK_ANSI : LIGHT_ANSI),
      background,
      foreground: hex(
        toRgb(
          token('--text-primary') ?? token('--text') ?? (dark ? '#f5f5f5' : '#1c1c1c'),
          background,
        ),
      ),
      cursor: hex(accentRgb),
      cursorAccent: background,
      selectionBackground: hex(mix(accentRgb, backgroundRgb, 0.35)),
    },
    fontFamily: withKoreanFallbacks(style.getPropertyValue('--font-mono').trim() || MONO_FALLBACK),
    fontSize: Number.isFinite(fontSize) && fontSize > 0 ? fontSize : FONT_SIZE_FALLBACK,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  }
}

let cached: { key: string; value: TerminalAppearance } | null = null
let stale = true

function subscribe(onChange: () => void): () => void {
  const notify = () => {
    stale = true
    onChange()
  }
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'style', 'class'],
  })
  const queries = ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)'].map((q) =>
    matchMedia(q),
  )
  for (const query of queries) query.addEventListener('change', notify)
  return () => {
    observer.disconnect()
    for (const query of queries) query.removeEventListener('change', notify)
  }
}

function getSnapshot(): TerminalAppearance {
  if (stale || !cached) {
    stale = false
    const value = readAppearance()
    const key = JSON.stringify(value)
    if (key !== cached?.key) cached = { key, value }
  }
  return cached.value
}

export function useTerminalAppearance(): TerminalAppearance {
  return useSyncExternalStore(subscribe, getSnapshot)
}
