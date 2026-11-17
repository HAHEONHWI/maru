import type { BrowserAppShortcut } from '../../shared/browser'

export type ShortcutInput = {
  readonly type: string
  readonly key: string
  readonly code: string
  readonly control: boolean
  readonly shift: boolean
  readonly alt: boolean
  readonly meta: boolean
}

/**
 * Map a guest before-input-event to an app shortcut Maru should handle.
 * macOS uses ⌘. Linux/Windows use Ctrl for palette/bots and Ctrl+Shift for
 * letter pane keys; Ctrl+Alt(+Shift) for focus/move arrows (spec 0013 / #115).
 */
export function matchBrowserAppShortcut(
  input: ShortcutInput,
  platform: NodeJS.Platform = process.platform,
): BrowserAppShortcut | null {
  if (input.type !== 'keyDown') return null
  const mac = platform === 'darwin'
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key
  const code = input.code

  if (mac) {
    if (!input.meta || input.control) return null
    if (isFocusMove(input) && input.alt) {
      return focusOrMove(input, input.shift)
    }
    if (input.alt) return null
    if (input.shift) {
      if (key === 'd' || code === 'KeyD') return 'split-down'
      if (key === 'o' || code === 'KeyO') return 'pop-out'
      if (key === 'Enter') return 'maximize'
      return null
    }
    return simpleMac(key, code)
  }

  // Linux / Windows
  if (!input.control || input.meta) return null

  if (isFocusMove(input) && input.alt) {
    return focusOrMove(input, input.shift)
  }

  if (input.alt && input.shift && (key === 'd' || code === 'KeyD')) {
    return 'split-down'
  }

  if (input.alt) return null

  if (!input.shift) {
    if (key === 'k' || code === 'KeyK') return 'palette'
    if (key === ',' || code === 'Comma') return 'settings'
    // Ctrl+T opens a new tab (#191); other letter pane keys stay on Ctrl+Shift.
    if (key === 't' || code === 'KeyT') return 'new-tab'
    return botSlot(key, code)
  }

  return simpleNonMacShift(key, code)
}

function simpleMac(key: string, code: string): BrowserAppShortcut | null {
  if (key === 'k' || code === 'KeyK') return 'palette'
  if (key === ',' || code === 'Comma') return 'settings'
  if (key === 't' || code === 'KeyT') return 'new-tab'
  if (key === 'w' || code === 'KeyW') return 'close-pane'
  if (key === 'l' || code === 'KeyL') return 'address'
  if (key === 'r' || code === 'KeyR') return 'reload'
  if (key === '[' || code === 'BracketLeft') return 'back'
  if (key === ']' || code === 'BracketRight') return 'forward'
  if (key === 'f' || code === 'KeyF') return 'find'
  if (key === 'd' || code === 'KeyD') return 'split-right'
  if (key === '=' || key === '+' || code === 'Equal') return 'zoom-in'
  if (key === '-' || code === 'Minus') return 'zoom-out'
  if (key === '0' || code === 'Digit0') return 'zoom-reset'
  return botSlot(key, code)
}

function simpleNonMacShift(key: string, code: string): BrowserAppShortcut | null {
  if (key === 'w' || code === 'KeyW') return 'close-pane'
  if (key === 'l' || code === 'KeyL') return 'address'
  if (key === 'r' || code === 'KeyR') return 'reload'
  if (key === '[' || code === 'BracketLeft') return 'back'
  if (key === ']' || code === 'BracketRight') return 'forward'
  if (key === 'f' || code === 'KeyF') return 'find'
  if (key === 'd' || code === 'KeyD') return 'split-right'
  if (key === 'o' || code === 'KeyO') return 'pop-out'
  if (key === 'Enter') return 'maximize'
  if (key === '=' || key === '+' || code === 'Equal') return 'zoom-in'
  if (key === '-' || code === 'Minus') return 'zoom-out'
  if (key === '0' || code === 'Digit0') return 'zoom-reset'
  return null
}

function botSlot(key: string, code: string): BrowserAppShortcut | null {
  const fromKey = Number(key)
  if (Number.isInteger(fromKey) && fromKey >= 1 && fromKey <= 8) {
    return `bot-${fromKey}` as BrowserAppShortcut
  }
  const match = /^Digit([1-8])$/.exec(code)
  if (match) return `bot-${match[1]}` as BrowserAppShortcut
  return null
}

function isFocusMove(input: ShortcutInput): boolean {
  return (
    input.code === 'ArrowLeft' ||
    input.code === 'ArrowRight' ||
    input.code === 'ArrowUp' ||
    input.code === 'ArrowDown' ||
    input.key === 'ArrowLeft' ||
    input.key === 'ArrowRight' ||
    input.key === 'ArrowUp' ||
    input.key === 'ArrowDown'
  )
}

function focusOrMove(input: ShortcutInput, move: boolean): BrowserAppShortcut | null {
  const dir =
    input.code === 'ArrowLeft' || input.key === 'ArrowLeft'
      ? 'left'
      : input.code === 'ArrowRight' || input.key === 'ArrowRight'
        ? 'right'
        : input.code === 'ArrowUp' || input.key === 'ArrowUp'
          ? 'up'
          : input.code === 'ArrowDown' || input.key === 'ArrowDown'
            ? 'down'
            : null
  if (!dir) return null
  return `${move ? 'move' : 'focus'}-${dir}` as BrowserAppShortcut
}
