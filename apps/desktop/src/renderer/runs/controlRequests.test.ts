import { describe, expect, it, vi } from 'vitest'
import type { SessionKey } from '../../shared/runs'
import { onRunControlRequest, requestRunControl, takePendingRunControl } from './controlRequests'

const key = 'run/local/w1' as SessionKey

describe('run control requests', () => {
  it('keeps a control request for a pane that has not attached yet', () => {
    requestRunControl(key, 'control')
    expect(takePendingRunControl(key)).toBe('control')
    expect(takePendingRunControl(key)).toBeNull()
  })

  it('hands requests straight to an open pane', () => {
    const listener = vi.fn()
    const stop = onRunControlRequest(key, listener)
    requestRunControl(key, 'watching')
    expect(listener).toHaveBeenCalledWith('watching')
    expect(takePendingRunControl(key)).toBeNull()
    stop()
  })

  it('drops a release for a pane that is not open', () => {
    requestRunControl(key, 'control')
    requestRunControl(key, 'watching')
    expect(takePendingRunControl(key)).toBeNull()
  })
})
