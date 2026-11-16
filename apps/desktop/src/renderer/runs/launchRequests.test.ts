import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestLaunch, resetLaunchRequests, subscribeLaunchRequest } from './launchRequests'

afterEach(() => {
  resetLaunchRequests()
})

describe('launchRequests', () => {
  it('delivers to a live subscriber', () => {
    const listener = vi.fn()
    subscribeLaunchRequest(listener)
    requestLaunch('terminal')
    expect(listener).toHaveBeenCalledWith('terminal')
  })

  it('queues until a subscriber appears', async () => {
    requestLaunch('run')
    const listener = vi.fn()
    subscribeLaunchRequest(listener)
    await Promise.resolve()
    expect(listener).toHaveBeenCalledWith('run')
  })
})
