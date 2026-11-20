import { AGENT_SHORTCUT_COUNT } from './assistant/context'
import { matchPaneKey } from './workspace/workspaceKeys'

type KeyFields = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>

function isMac(platform: string): boolean {
  return platform === 'darwin'
}

function hasAppModifier(event: KeyFields, platform: string): boolean {
  return isMac(platform) ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

/**
 * Global chords handled by the assistant shell (palette, settings, bots,
 * new topic). Kept in sync with `AssistantPanel` window keydown handling and
 * File/app menu accelerators (`CmdOrCtrl+,` for settings).
 */
export type GlobalAppShortcut =
  | { readonly type: 'palette' }
  | { readonly type: 'settings' }
  | { readonly type: 'new-topic' }
  | { readonly type: 'bot'; readonly slot: number }

export function matchGlobalAppShortcut(
  event: KeyFields,
  platform: string,
): GlobalAppShortcut | null {
  if (!hasAppModifier(event, platform)) return null

  if (event.altKey) {
    if (event.shiftKey) return null
    const match = /^Digit([1-9])$/.exec(event.code) ?? /^([1-9])$/.exec(event.key)
    const slot = match ? Number(match[1]) : 0
    return slot >= 1 && slot <= AGENT_SHORTCUT_COUNT ? { type: 'bot', slot } : null
  }

  if (event.shiftKey) {
    if (event.code === 'KeyN' || event.key.toLowerCase() === 'n') {
      return { type: 'new-topic' }
    }
    return null
  }

  if (event.key === ',' || event.code === 'Comma') {
    return { type: 'settings' }
  }
  if (event.code === 'KeyK' || event.key.toLowerCase() === 'k') {
    return { type: 'palette' }
  }
  return null
}

/**
 * True when a focused ghostty terminal must not encode this key.
 *
 * ghostty-web 0.4.0 `stopPropagation`s encoded chords, which blocks the
 * window listeners and can starve Electron menu accelerators. Returning true
 * from `attachCustomKeyEventHandler` makes it `preventDefault` only, so the
 * event still bubbles to `useWorkspaceKeyboard` / `AssistantPanel`.
 *
 * Derived from `matchPaneKey` (spec 0013 pane chords), `matchGlobalAppShortcut`
 * (shell chords + settings accelerator), and on macOS any remaining Meta chord
 * (shells use Ctrl, not Cmd).
 */
export function terminalDefersToApp(event: KeyFields, platform: string): boolean {
  if (matchPaneKey(event, platform)) return true
  if (matchGlobalAppShortcut(event, platform)) return true
  // Catch-all for macOS Cmd chords the registries above do not list yet
  // (e.g. future Cmd+Shift+[ / ]). Keeps them out of the PTY.
  return isMac(platform) && event.metaKey && !event.ctrlKey
}
