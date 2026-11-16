/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findPane, listPanes } from '../workspace/splitTree'
import { getWorkspaceState, openUrlInPane, resetWorkspaceState } from '../workspace/workspaceStore'
import {
  linkOpenTarget,
  openLinkFromGesture,
  openLinkInAside,
  openLinkInBrowserPane,
} from './openLink'

vi.mock('../workspace/focusPaneContent', () => ({
  focusPaneContent: vi.fn(),
}))

describe('linkOpenTarget', () => {
  it('opens chat links in the pane, Aside on shift', () => {
    expect(linkOpenTarget({ shiftKey: false, metaKey: false, ctrlKey: false }, 'chat')).toBe('pane')
    expect(linkOpenTarget({ shiftKey: true, metaKey: false, ctrlKey: false }, 'chat')).toBe('aside')
  })

  it('opens terminal links only with ⌘/Ctrl, Aside on shift', () => {
    expect(linkOpenTarget({ shiftKey: false, metaKey: false, ctrlKey: false }, 'terminal')).toBe(
      null,
    )
    expect(linkOpenTarget({ shiftKey: false, metaKey: true, ctrlKey: false }, 'terminal')).toBe(
      'pane',
    )
    expect(linkOpenTarget({ shiftKey: false, metaKey: false, ctrlKey: true }, 'terminal')).toBe(
      'pane',
    )
    expect(linkOpenTarget({ shiftKey: true, metaKey: false, ctrlKey: false }, 'terminal')).toBe(
      'aside',
    )
  })
})

describe('openLinkInBrowserPane / openLinkInAside', () => {
  const openExternal = vi.fn(async () => true)

  beforeEach(() => {
    resetWorkspaceState()
    openExternal.mockClear()
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { browser: { openExternal } },
    })
  })

  afterEach(() => {
    resetWorkspaceState()
    Reflect.deleteProperty(window, 'maru')
  })

  it('opens http(s) links in a browser pane', () => {
    openLinkInBrowserPane('https://example.com/docs')
    const browser = listPanes(getWorkspaceState().tree).find((pane) => pane.kind === 'browser')
    expect(browser?.ref).toBe('https://example.com/docs')
    expect(getWorkspaceState().focusedPaneId).toBe(browser?.id)
  })

  it('reuses the focused browser pane for a second link', () => {
    openUrlInPane('https://example.com/')
    const first = listPanes(getWorkspaceState().tree).find((pane) => pane.kind === 'browser')
    expect(first).toBeTruthy()
    if (!first) throw new Error('expected browser')
    openLinkInBrowserPane('https://example.com/docs')
    expect(findPane(getWorkspaceState().tree, first.id)?.ref).toBe('https://example.com/docs')
    expect(
      listPanes(getWorkspaceState().tree).filter((pane) => pane.kind === 'browser'),
    ).toHaveLength(1)
  })

  it('ignores javascript: and file: schemes', () => {
    const before = structuredClone(getWorkspaceState())
    openLinkInBrowserPane('javascript:alert(1)')
    openLinkInBrowserPane('file:///tmp/x')
    expect(getWorkspaceState().tree).toEqual(before.tree)
    openLinkInAside('javascript:alert(1)')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('opens Aside through the browser bridge', () => {
    openLinkInAside('https://example.com/')
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
  })

  it('routes shift-click gestures to Aside', () => {
    openLinkFromGesture(
      'https://example.com/',
      { shiftKey: true, metaKey: false, ctrlKey: false },
      'chat',
    )
    expect(openExternal).toHaveBeenCalledWith('https://example.com/')
  })
})
