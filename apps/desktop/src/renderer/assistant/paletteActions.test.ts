// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  listPaletteActions,
  recentPaletteActionIds,
  registerPaletteAction,
  rememberPaletteAction,
  resetPaletteActions,
} from './paletteActions'
import { getWorkspaceState, resetWorkspaceState } from '../workspace/workspaceStore'
import { isSplit } from '../workspace/splitTree'

afterEach(() => {
  resetPaletteActions()
  resetWorkspaceState()
})

describe('paletteActions registry', () => {
  it('registers builtin workspace, open, and settings actions', () => {
    const ids = listPaletteActions().map((action) => action.id)
    expect(ids).toContain('workspace:split-right')
    expect(ids).toContain('workspace:reset-layout')
    expect(ids).toContain('open:new-terminal')
    expect(ids).toContain('open:url')
    expect(ids).toContain('settings:clear-browsing-history')
  })

  it('lets later features add an action by id', () => {
    registerPaletteAction({
      id: 'open:custom',
      group: 'open',
      title: 'Custom open',
      icon: 'plus',
      run: () => undefined,
    })
    expect(listPaletteActions().some((action) => action.id === 'open:custom')).toBe(true)
  })

  it('remembers recent action ids newest first and capped at five', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) rememberPaletteAction(id)
    expect(recentPaletteActionIds()).toEqual(['f', 'e', 'd', 'c', 'b'])
    rememberPaletteAction('c')
    expect(recentPaletteActionIds()[0]).toBe('c')
  })

  it('runs split right from the registry against the workspace store', () => {
    const action = listPaletteActions().find((entry) => entry.id === 'workspace:split-right')
    expect(action?.run).toBeTypeOf('function')
    action?.run?.({
      platform: 'linux',
      store: { getState: () => ({ view: null }), dispatch: vi.fn() } as never,
      openSettings: vi.fn(),
      openRailRuns: vi.fn(),
      browserHistoryClear: null,
    })
    expect(isSplit(getWorkspaceState().tree)).toBe(true)
  })

  it('disables dock back when nothing is popped out', () => {
    const action = listPaletteActions().find((entry) => entry.id === 'workspace:dock-back')
    expect(
      action?.disabled?.({
        platform: 'linux',
        store: { getState: () => ({ view: null }), dispatch: vi.fn() } as never,
        openSettings: vi.fn(),
        openRailRuns: vi.fn(),
        browserHistoryClear: null,
      }),
    ).toBe(true)
  })
})
