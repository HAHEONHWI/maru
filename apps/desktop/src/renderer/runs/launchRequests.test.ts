import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestNewRun, resetLaunchRequests, subscribeRunLaunch } from './launchRequests'

afterEach(() => {
  resetLaunchRequests()
})

describe('launchRequests', () => {
  it('delivers to a live subscriber with the requesting pane', () => {
    const listener = vi.fn()
    subscribeRunLaunch(listener)
    requestNewRun({ intoPaneId: 'pane-2' })
    expect(listener).toHaveBeenCalledWith({ intoPaneId: 'pane-2' })
  })

  it('queues until a subscriber appears', async () => {
    requestNewRun()
    const listener = vi.fn()
    subscribeRunLaunch(listener)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledWith({})
  })
})
