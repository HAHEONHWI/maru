import { describe, expect, it } from 'vitest'
import {
  shellRailOpen,
  sidebarFoldsForOpenRail,
  sidebarToggleAction,
  type ShellFitInput,
} from './shellFit'

const open: ShellFitInput = {
  windowWidth: 640,
  sidebarWidth: 272,
  railWidth: 320,
  railOpen: true,
  userCollapsed: false,
}

describe('shellRailOpen', () => {
  it('stays closed when a layout saved the rail open', () => {
    expect(shellRailOpen(true)).toBe(false)
    expect(shellRailOpen(false)).toBe(false)
  })
})

describe('sidebarFoldsForOpenRail', () => {
  it('folds at 640 so the chat is not covered by the floating rail', () => {
    expect(sidebarFoldsForOpenRail(open)).toBe(true)
  })

  it('leaves the sidebar expanded at laptop and wide widths', () => {
    expect(sidebarFoldsForOpenRail({ ...open, windowWidth: 1280 })).toBe(false)
    expect(sidebarFoldsForOpenRail({ ...open, windowWidth: 1920 })).toBe(false)
  })

  it('folds only when the three columns cannot share the window', () => {
    expect(sidebarFoldsForOpenRail({ ...open, windowWidth: 900 })).toBe(false)
    expect(sidebarFoldsForOpenRail({ ...open, windowWidth: 831 })).toBe(true)
  })

  it('does not fold when the rail is closed or the user already collapsed', () => {
    expect(sidebarFoldsForOpenRail({ ...open, railOpen: false })).toBe(false)
    expect(sidebarFoldsForOpenRail({ ...open, userCollapsed: true })).toBe(false)
  })

  it('does not fold when the viewport has not been measured', () => {
    expect(sidebarFoldsForOpenRail({ ...open, windowWidth: 0 })).toBe(false)
  })

  it('folds custom wide panels even above the default breakpoint', () => {
    expect(
      sidebarFoldsForOpenRail({
        windowWidth: 1000,
        sidebarWidth: 420,
        railWidth: 560,
        railOpen: true,
        userCollapsed: false,
      }),
    ).toBe(true)
  })
})

describe('sidebarToggleAction', () => {
  it('closes the rail when expanding would cover the chat', () => {
    expect(sidebarToggleAction(open)).toBe('expand-and-close-rail')
    expect(sidebarToggleAction({ ...open, userCollapsed: true })).toBe('expand-and-close-rail')
  })

  it('toggles normally when the rail is closed or the window has room', () => {
    expect(sidebarToggleAction({ ...open, railOpen: false })).toBe('toggle')
    expect(sidebarToggleAction({ ...open, windowWidth: 1280 })).toBe('toggle')
    expect(sidebarToggleAction({ ...open, windowWidth: 1280, userCollapsed: true })).toBe('toggle')
    expect(sidebarToggleAction({ ...open, windowWidth: 0, userCollapsed: true })).toBe('toggle')
  })
})
