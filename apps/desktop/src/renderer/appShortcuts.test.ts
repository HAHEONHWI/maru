import { describe, expect, it } from 'vitest'
import { matchGlobalAppShortcut, quickChatShortcutLabel, terminalDefersToApp } from './appShortcuts'

const key = (
  overrides: Partial<{
    key: string
    code: string
    shiftKey: boolean
    ctrlKey: boolean
    altKey: boolean
    metaKey: boolean
  }>,
) => ({
  key: '',
  code: '',
  shiftKey: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  ...overrides,
})

describe('matchGlobalAppShortcut', () => {
  it('matches palette, settings, and bots on macOS', () => {
    expect(
      matchGlobalAppShortcut(key({ key: 'k', code: 'KeyK', metaKey: true }), 'darwin'),
    ).toEqual({ type: 'palette' })
    expect(
      matchGlobalAppShortcut(key({ key: ',', code: 'Comma', metaKey: true }), 'darwin'),
    ).toEqual({ type: 'settings' })
    expect(
      matchGlobalAppShortcut(
        key({ key: '£', code: 'Digit3', metaKey: true, altKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'bot', slot: 3 })
    expect(
      matchGlobalAppShortcut(key({ key: '3', code: 'Digit3', metaKey: true }), 'darwin'),
    ).toBeNull()
    expect(
      matchGlobalAppShortcut(
        key({ key: 'n', code: 'KeyN', metaKey: true, shiftKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'new-document' })
    expect(
      matchGlobalAppShortcut(
        key({ key: 'f', code: 'KeyF', metaKey: true, shiftKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'search-documents' })
    expect(
      matchGlobalAppShortcut(
        key({ key: 'k', code: 'KeyK', metaKey: true, shiftKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'quick-chat' })
    expect(
      matchGlobalAppShortcut(
        key({ key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: true }),
        'linux',
      ),
    ).toEqual({ type: 'quick-chat' })
    expect(quickChatShortcutLabel('darwin')).toBe('⌘⇧K')
    expect(quickChatShortcutLabel('linux')).toBe('Ctrl+Shift+K')
    expect(
      matchGlobalAppShortcut(
        key({ key: 'p', code: 'KeyP', metaKey: true, shiftKey: true }),
        'darwin',
      ),
    ).toBeNull()
  })

  it('uses Ctrl on Linux and ignores Alt', () => {
    expect(matchGlobalAppShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), 'linux')).toEqual(
      {
        type: 'palette',
      },
    )
    expect(
      matchGlobalAppShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true }), 'linux'),
    ).toBeNull()
    expect(
      matchGlobalAppShortcut(key({ key: 'k', code: 'KeyK', metaKey: true }), 'linux'),
    ).toBeNull()
  })
})

describe('terminalDefersToApp', () => {
  it('defers Cmd+T on macOS so the new-tab action can run, and leaves Ctrl+T for the shell', () => {
    expect(terminalDefersToApp(key({ key: 't', code: 'KeyT', metaKey: true }), 'darwin')).toBe(true)
    expect(terminalDefersToApp(key({ key: 't', code: 'KeyT', ctrlKey: true }), 'darwin')).toBe(
      false,
    )
  })

  it('defers Ctrl+T on Linux (new tab) and leaves plain Ctrl letter chords for the shell', () => {
    expect(terminalDefersToApp(key({ key: 't', code: 'KeyT', ctrlKey: true }), 'linux')).toBe(true)
    expect(terminalDefersToApp(key({ key: 'c', code: 'KeyC', ctrlKey: true }), 'linux')).toBe(false)
    expect(terminalDefersToApp(key({ key: 'd', code: 'KeyD', ctrlKey: true }), 'linux')).toBe(false)
  })

  it('defers pane close, palette, settings, and bot slots from the app registries', () => {
    expect(terminalDefersToApp(key({ key: 'w', code: 'KeyW', metaKey: true }), 'darwin')).toBe(true)
    expect(
      terminalDefersToApp(key({ key: 't', code: 'KeyT', metaKey: true, shiftKey: true }), 'darwin'),
    ).toBe(true)
    expect(
      terminalDefersToApp(key({ key: 't', code: 'KeyT', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toBe(true)
    expect(terminalDefersToApp(key({ key: 'k', code: 'KeyK', metaKey: true }), 'darwin')).toBe(true)
    expect(terminalDefersToApp(key({ key: ',', code: 'Comma', metaKey: true }), 'darwin')).toBe(
      true,
    )
    expect(terminalDefersToApp(key({ key: '1', code: 'Digit1', metaKey: true }), 'darwin')).toBe(
      true,
    )
    expect(
      terminalDefersToApp(key({ key: 'w', code: 'KeyW', ctrlKey: true, shiftKey: true }), 'linux'),
    ).toBe(true)
  })

  it('defers other macOS Cmd chords so ghostty does not swallow them, without taking Ctrl/Alt alone', () => {
    expect(
      terminalDefersToApp(
        key({ key: '[', code: 'BracketLeft', metaKey: true, shiftKey: true }),
        'darwin',
      ),
    ).toBe(true)
    expect(terminalDefersToApp(key({ key: 'a', code: 'KeyA' }), 'darwin')).toBe(false)
    expect(terminalDefersToApp(key({ key: 'c', code: 'KeyC', ctrlKey: true }), 'darwin')).toBe(
      false,
    )
  })
})

describe('tab and bot chords', () => {
  it('opens bots with Ctrl+Alt+digit on Linux and Cmd+Alt+digit on macOS', () => {
    expect(
      matchGlobalAppShortcut(
        key({ key: '2', code: 'Digit2', ctrlKey: true, altKey: true }),
        'linux',
      ),
    ).toEqual({ type: 'bot', slot: 2 })
    expect(
      matchGlobalAppShortcut(
        key({ key: '0', code: 'Digit0', ctrlKey: true, altKey: true }),
        'linux',
      ),
    ).toBeNull()
    expect(
      matchGlobalAppShortcut(
        key({ key: '¡', code: 'Digit1', metaKey: true, altKey: true }),
        'darwin',
      ),
    ).toEqual({ type: 'bot', slot: 1 })
    expect(
      matchGlobalAppShortcut(key({ key: '2', code: 'Digit2', ctrlKey: true }), 'linux'),
    ).toBeNull()
    expect(
      matchGlobalAppShortcut(
        key({ key: 'n', code: 'KeyN', ctrlKey: true, shiftKey: true }),
        'linux',
      ),
    ).toEqual({ type: 'new-document' })
    expect(
      matchGlobalAppShortcut(key({ key: 'f', code: 'KeyF', ctrlKey: true, altKey: true }), 'linux'),
    ).toEqual({ type: 'search-documents' })
    expect(
      matchGlobalAppShortcut(
        key({ key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true }),
        'linux',
      ),
    ).toBeNull()
  })

  it('keeps tab chords out of the terminal', () => {
    expect(terminalDefersToApp(key({ key: '2', code: 'Digit2', ctrlKey: true }), 'linux')).toBe(
      true,
    )
    expect(
      terminalDefersToApp(key({ key: '2', code: 'Digit2', ctrlKey: true, altKey: true }), 'linux'),
    ).toBe(true)
    expect(terminalDefersToApp(key({ key: 'Tab', code: 'Tab', ctrlKey: true }), 'linux')).toBe(true)
    expect(terminalDefersToApp(key({ key: 'Tab', code: 'Tab', ctrlKey: true }), 'darwin')).toBe(
      true,
    )
    expect(terminalDefersToApp(key({ key: 'Tab', code: 'Tab' }), 'linux')).toBe(false)
  })
})
