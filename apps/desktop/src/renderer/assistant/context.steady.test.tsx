// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Run } from '../../shared/assistant'
import {
  AssistantContext,
  useAssistantState,
  useSteadyAssistantState,
  type AssistantEnvironment,
} from './context'
import { initialState, type AssistantState, type AssistantStore } from './store'

afterEach(cleanup)

function fakeStore() {
  let state: AssistantState = initialState
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as AssistantStore
  const set = (next: AssistantState) => {
    state = next
    act(() => {
      for (const listener of listeners) listener()
    })
  }
  return { store, set, get: () => state }
}

function streamed(draft: string): Run {
  return {
    runId: 'run-1',
    sessionKey: 'agent:test:main',
    agentId: 'test',
    state: 'running',
    startedAt: 1,
    endedAt: null,
    progress: null,
    draft,
    error: null,
    steps: [],
  }
}

describe('useSteadyAssistantState', () => {
  it('keeps its value while only a run changes and follows every other change', () => {
    const { store, set, get } = fakeStore()
    const renders = { steady: 0, whole: 0 }
    let seen: unknown = null
    function Steady() {
      renders.steady += 1
      seen = useSteadyAssistantState()
      return null
    }
    function Whole() {
      renders.whole += 1
      useAssistantState()
      return null
    }
    render(
      <AssistantContext.Provider value={{ store } as AssistantEnvironment}>
        <Steady />
        <Whole />
      </AssistantContext.Provider>,
    )
    expect(renders).toEqual({ steady: 1, whole: 1 })
    const first = seen

    set({ ...get(), runs: { 'run-1': streamed('Here') } })
    set({ ...get(), runs: { 'run-1': streamed('Here is') } })
    expect(renders).toEqual({ steady: 1, whole: 3 })
    expect(seen).toBe(first)

    set({ ...get(), synced: !get().synced })
    expect(renders).toEqual({ steady: 2, whole: 4 })
    expect(seen).toBe(get())
  })
})
