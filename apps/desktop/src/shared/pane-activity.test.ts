import { describe, expect, it } from 'vitest'
import {
  DISABLE_PANE_LEAN_FLAG,
  LEAN_PANE_MEMORY_BUDGET_MB,
  LEAN_PANE_REFERENCE_LAYOUT,
  resolvePaneActivity,
  resolvePaneActivityForRuntime,
  TERMINAL_SCROLLBACK_LINES,
} from './pane-activity'

describe('resolvePaneActivity', () => {
  it('suspends when the document is hidden or the pane is not visible', () => {
    expect(resolvePaneActivity({ documentHidden: true, paneVisible: true, focused: true })).toBe(
      'suspended',
    )
    expect(resolvePaneActivity({ documentHidden: false, paneVisible: false, focused: true })).toBe(
      'suspended',
    )
  })

  it('marks visible unfocused panes as background', () => {
    expect(resolvePaneActivity({ documentHidden: false, paneVisible: true, focused: false })).toBe(
      'background',
    )
  })

  it('marks the focused visible pane as foreground', () => {
    expect(resolvePaneActivity({ documentHidden: false, paneVisible: true, focused: true })).toBe(
      'foreground',
    )
  })
})

describe('resolvePaneActivityForRuntime', () => {
  it('forces foreground when the lean disable flag is set (measure before)', () => {
    expect(
      resolvePaneActivityForRuntime(
        { documentHidden: true, paneVisible: false, focused: false },
        { [DISABLE_PANE_LEAN_FLAG]: true },
      ),
    ).toBe('foreground')
  })
})

describe('lean pane budget constants', () => {
  it('keeps scrollback shorter for background and suspended panes', () => {
    expect(TERMINAL_SCROLLBACK_LINES.background).toBeLessThan(TERMINAL_SCROLLBACK_LINES.foreground)
    expect(TERMINAL_SCROLLBACK_LINES.suspended).toBeLessThan(TERMINAL_SCROLLBACK_LINES.background)
  })

  it('states the reference layout and memory ceilings used in #123', () => {
    expect(LEAN_PANE_REFERENCE_LAYOUT).toEqual({
      chat: 1,
      terminalOrRun: 6,
      browser: 2,
      poppedOutWindows: 1,
    })
    expect(LEAN_PANE_MEMORY_BUDGET_MB.defaultLayoutTotal).toBeLessThanOrEqual(
      LEAN_PANE_MEMORY_BUDGET_MB.referenceLayoutTotal,
    )
  })
})
