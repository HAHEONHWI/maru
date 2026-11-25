import { describe, expect, it } from 'vitest'
import {
  beginTerminalOpen,
  bindTerminalOpen,
  formatTerminalOpen,
  terminalOpenFor,
} from './terminalOpenTiming'

describe('formatTerminalOpen', () => {
  it('prints milliseconds from the key press and skips missing marks', () => {
    expect(
      formatTerminalOpen('term/local/a', {
        keyPress: 1000,
        ipcStart: 1001.4,
        shellDone: 1022,
        ipcReturn: 1025,
        wasmReady: 1010,
        transportAttached: 1040,
        firstByte: 1048,
        firstPaint: 1042,
      }),
    ).toBe(
      'terminal open term/local/a: keyPress 0, ipcStart 1, shellDone 22, ipcReturn 25, wasmReady 10, transportAttached 40, firstByte 48, firstPaint 42 ms',
    )
    expect(formatTerminalOpen('term/local/a', { keyPress: 5, ipcReturn: 20 })).toBe(
      'terminal open term/local/a: keyPress 0, ipcReturn 15 ms',
    )
  })
})

describe('beginTerminalOpen', () => {
  it('records each mark once and keeps the trace for that session', () => {
    let clock = 10
    const trace = beginTerminalOpen(() => clock)
    trace.mark('keyPress')
    clock = 15
    trace.mark('keyPress')
    trace.mark('ipcStart')
    trace.set('shellDone', 22)
    bindTerminalOpen('term/local/new', trace)
    expect(trace.marks).toEqual({ keyPress: 10, ipcStart: 15, shellDone: 22 })
    expect(terminalOpenFor('term/local/new')).toBe(trace)
  })
})
