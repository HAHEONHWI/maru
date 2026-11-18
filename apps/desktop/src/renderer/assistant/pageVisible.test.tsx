// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkersApi, WorkersSnapshot } from '../../shared/jobs'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantStore } from './store'
import { useJobs } from './useJobs'
import { useJobSubtitles } from './useJobSubtitles'

const snapshot: WorkersSnapshot = {
  agentId: 'chief',
  sessionKey: null,
  workers: [],
  gaps: [],
  fetchedAt: 0,
}

let visibility: DocumentVisibilityState = 'visible'

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

function setup() {
  const stop = vi.fn()
  const watch = vi.fn((_input: unknown, callback: (next: WorkersSnapshot) => void) => {
    callback(snapshot)
    return stop
  })
  const list = vi.fn(async () => snapshot)
  const store = {
    getState: () => ({ view: null }),
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  const environment = {
    store,
    workers: { watch, list } as unknown as WorkersApi,
  } as AssistantEnvironment
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AssistantContext.Provider value={environment}>{children}</AssistantContext.Provider>
  )
  return { watch, stop, list, wrapper }
}

beforeEach(() => {
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Workers polling and window visibility', () => {
  it('stops the Workers watch while hidden, keeps the last list, and watches again when shown', () => {
    const { watch, stop, wrapper } = setup()
    const { result } = renderHook(() => useJobs('chief', null), { wrapper })
    expect(watch).toHaveBeenCalledTimes(1)
    expect(result.current).toEqual(snapshot)

    setVisibility('hidden')
    expect(stop).toHaveBeenCalledTimes(1)
    expect(result.current).toEqual(snapshot)

    setVisibility('visible')
    expect(watch).toHaveBeenCalledTimes(2)
  })

  it('does not poll roster subtitles while hidden and reads at once when shown', async () => {
    vi.useFakeTimers()
    const { list, wrapper } = setup()
    const agentIds = ['chief', 'research']
    renderHook(() => useJobSubtitles(agentIds), { wrapper })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(list).toHaveBeenCalledTimes(2)

    setVisibility('hidden')
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(list).toHaveBeenCalledTimes(2)

    setVisibility('visible')
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(list).toHaveBeenCalledTimes(4)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(list).toHaveBeenCalledTimes(6)
  })
})
