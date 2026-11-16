import { afterEach, describe, expect, it, vi } from 'vitest'
import { SUSPENDED_OUTPUT_CAP_BYTES } from '../../../shared/pane-activity'
import { TerminalWriteGate } from './writeGate'

afterEach(() => {
  vi.useRealTimers()
})

describe('TerminalWriteGate', () => {
  it('writes immediately in foreground', () => {
    const write = vi.fn()
    const gate = new TerminalWriteGate({ write, resync: vi.fn() })
    gate.setActivity('foreground')
    gate.push('hello')
    expect(write).toHaveBeenCalledWith('hello')
  })

  it('coalesces background writes on an interval', () => {
    vi.useFakeTimers()
    const write = vi.fn()
    const gate = new TerminalWriteGate({ write, resync: vi.fn() }, 100)
    gate.setActivity('background')
    gate.push('a')
    gate.push('b')
    expect(write).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(write).toHaveBeenCalledWith('ab')
  })

  it('does not write while suspended and flushes on resume', () => {
    const write = vi.fn()
    const resync = vi.fn()
    const gate = new TerminalWriteGate({ write, resync })
    gate.setActivity('suspended')
    gate.push('hidden')
    expect(write).not.toHaveBeenCalled()
    gate.setActivity('foreground')
    expect(write).toHaveBeenCalledWith('hidden')
    expect(resync).not.toHaveBeenCalled()
  })

  it('resyncs after suspended output was trimmed past the cap', () => {
    const write = vi.fn()
    const resync = vi.fn()
    const gate = new TerminalWriteGate({ write, resync }, 100, 32)
    gate.setActivity('suspended')
    gate.push('x'.repeat(80))
    expect(gate.pendingBytes()).toBeLessThanOrEqual(32)
    gate.setActivity('foreground')
    expect(resync).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
  })

  it('uses the shared suspended cap constant by default', () => {
    const gate = new TerminalWriteGate({ write: vi.fn(), resync: vi.fn() })
    gate.setActivity('suspended')
    gate.push('y'.repeat(SUSPENDED_OUTPUT_CAP_BYTES + 200))
    expect(gate.pendingBytes()).toBeLessThanOrEqual(SUSPENDED_OUTPUT_CAP_BYTES)
  })
})
