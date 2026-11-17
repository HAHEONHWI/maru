// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  isShortcutBlockedTarget,
  matchPaneKey,
  paneActionFromBrowserShortcut,
  paneShortcutLabels,
} from './workspaceKeys'

function key(
  partial: Partial<KeyboardEvent> & Pick<KeyboardEvent, 'key' | 'code'>,
): Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'> {
  return {
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...partial,
  }
}

describe('matchPaneKey on macOS', () => {
  it('matches new-tab, split, maximize, pop-out, and close', () => {
    expect(matchPaneKey(key({ key: 't', code: 'KeyT', metaKey: true }), 'darwin')).toEqual({
      type: 'new-tab',
    })
    expect(matchPaneKey(key({ key: 'd', code: 'KeyD', metaKey: true }), 'darwin')).toEqual({
      type: 'split',
      direction: 'row',
    })
    expect(
      matchPaneKey(key({ key: 'd', code: 'KeyD', metaKey: true, shiftKey: true }), 'darwin'),
    ).toEqual({ type: 'split', direction: 'column' })
    expect(
      matchPaneKey(key({ key: 'Enter', code: 'Enter', metaKey: true, shiftKey: true }), 'darwin'),
    ).toEqual({ type: 'maximize' })
    expect(
      matchPaneKey(key({ key: 'o', code: 'KeyO', metaKey: true, shiftKey: true }), 'darwin'),
    ).toEqual({ type: 'pop-out' })
    expect(matchPaneKey(key({ key: 'w', code: 'KeyW', metaKey: true }), 'darwin')).toEqual({
      type: 'close',
    })
  })

  it('matches focus and move with option and arrows', () => {
    expect(
      matchPaneKey(
        key({ key: 'ArrowRight', code: 'ArrowRight', metaKey: true, altKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'focus', direction: 'right' })
    expect(
      matchPaneKey(
        key({
          key: 'ArrowLeft',
          code: 'ArrowLeft',
          metaKey: true,
          altKey: true,
          shiftKey: true,
        }),
        'darwin',
      ),
    ).toEqual({ type: 'move', direction: 'left' })
  })

  it('ignores bare ctrl chords so the shell keeps Ctrl+D and Ctrl+W', () => {
    expect(matchPaneKey(key({ key: 'd', code: 'KeyD', ctrlKey: true }), 'darwin')).toBeNull()
    expect(matchPaneKey(key({ key: 'w', code: 'KeyW', ctrlKey: true }), 'darwin')).toBeNull()
  })
})

describe('matchPaneKey on Linux', () => {
  it('uses Ctrl+T for new tab and Ctrl+Shift for split, maximize, pop-out, and close', () => {
    expect(matchPaneKey(key({ key: 't', code: 'KeyT', ctrlKey: true }), 'linux')).toEqual({
      type: 'new-tab',
    })
    expect(
      matchPaneKey(key({ key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toEqual({ type: 'split', direction: 'row' })
    expect(
      matchPaneKey(
        key({ key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: true, altKey: true }),
        'linux',
      ),
    ).toEqual({ type: 'split', direction: 'column' })
    expect(
      matchPaneKey(key({ key: 'Enter', code: 'Enter', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toEqual({ type: 'maximize' })
    expect(
      matchPaneKey(key({ key: 'o', code: 'KeyO', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toEqual({ type: 'pop-out' })
    expect(
      matchPaneKey(key({ key: 'w', code: 'KeyW', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toEqual({ type: 'close' })
  })

  it('leaves Ctrl+D and Ctrl+W for the shell', () => {
    expect(matchPaneKey(key({ key: 'd', code: 'KeyD', ctrlKey: true }), 'linux')).toBeNull()
    expect(matchPaneKey(key({ key: 'w', code: 'KeyW', ctrlKey: true }), 'linux')).toBeNull()
  })

  it('matches focus and move with Ctrl+Alt arrows', () => {
    expect(
      matchPaneKey(
        key({ key: 'ArrowDown', code: 'ArrowDown', ctrlKey: true, altKey: true }),
        'linux',
      ),
    ).toEqual({ type: 'focus', direction: 'down' })
    expect(
      matchPaneKey(
        key({
          key: 'ArrowUp',
          code: 'ArrowUp',
          ctrlKey: true,
          altKey: true,
          shiftKey: true,
        }),
        'linux',
      ),
    ).toEqual({ type: 'move', direction: 'up' })
  })
})

describe('matchPaneKey F6', () => {
  it('cycles regions with bare F6 on every platform', () => {
    expect(matchPaneKey(key({ key: 'F6', code: 'F6' }), 'darwin')).toEqual({
      type: 'cycle-region',
    })
    expect(matchPaneKey(key({ key: 'F6', code: 'F6' }), 'linux')).toEqual({
      type: 'cycle-region',
    })
    expect(matchPaneKey(key({ key: 'F6', code: 'F6', ctrlKey: true }), 'linux')).toBeNull()
  })
})

describe('paneShortcutLabels', () => {
  it('returns mac and linux labels', () => {
    expect(paneShortcutLabels('darwin').newTab).toBe('⌘T')
    expect(paneShortcutLabels('darwin').splitRight).toBe('⌘D')
    expect(paneShortcutLabels('darwin').popOut).toBe('⌘⇧O')
    expect(paneShortcutLabels('linux').newTab).toBe('Ctrl+T')
    expect(paneShortcutLabels('linux').close).toBe('Ctrl+Shift+W')
    expect(paneShortcutLabels('linux').popOut).toBe('Ctrl+Shift+O')
  })
})

describe('paneActionFromBrowserShortcut', () => {
  it('maps guest-relayed pane chords', () => {
    expect(paneActionFromBrowserShortcut('new-tab')).toEqual({ type: 'new-tab' })
    expect(paneActionFromBrowserShortcut('split-right')).toEqual({
      type: 'split',
      direction: 'row',
    })
    expect(paneActionFromBrowserShortcut('focus-down')).toEqual({
      type: 'focus',
      direction: 'down',
    })
    expect(paneActionFromBrowserShortcut('move-up')).toEqual({ type: 'move', direction: 'up' })
    expect(paneActionFromBrowserShortcut('maximize')).toEqual({ type: 'maximize' })
    expect(paneActionFromBrowserShortcut('pop-out')).toEqual({ type: 'pop-out' })
    expect(paneActionFromBrowserShortcut('close-pane')).toEqual({ type: 'close' })
    expect(paneActionFromBrowserShortcut('palette')).toBeNull()
  })
})

describe('isShortcutBlockedTarget', () => {
  it('blocks dialogs', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    const input = document.createElement('input')
    dialog.appendChild(input)
    document.body.appendChild(dialog)
    expect(isShortcutBlockedTarget(input)).toBe(true)
    dialog.remove()
  })
})
