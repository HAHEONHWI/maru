import { describe, expect, it, vi } from 'vitest'
import type { Run, RunState } from '../../shared/assistant'
import { createMessageQueueStore, type SessionQueue } from './messageQueueModel'
import { QUEUE_SETTLE_MS, sendQueuedNow, startQueueDispatch } from './queueDispatch'
import {
  applyPush,
  initialState,
  type AssistantState,
  type AssistantStore,
  type SendOptions,
  type StoreEvent,
} from './store'

const keyA = 'agent:pm:main'
const keyB = 'agent:writer:main'
const workerKey = 'agent:pm:subagent:w1'

function run(runId: string, sessionKey: string, state: RunState): Run {
  return {
    runId,
    sessionKey,
    agentId: sessionKey.split(':')[1] ?? 'pm',
    state,
    startedAt: 1,
    endedAt: state === 'running' ? null : 2,
    progress: null,
    draft: '',
    error: null,
    steps: [],
  }
}

type Sent = { text: string; sessionKey: string | undefined; options: SendOptions | undefined }

function harness(options: { synced?: boolean; stored?: Record<string, SessionQueue> } = {}) {
  let state: AssistantState = { ...initialState, synced: options.synced ?? true }
  const listeners = new Set<() => void>()
  const sent: Sent[] = []
  const store = {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    send: vi.fn(
      async (text: string, _files: File[], sessionKey?: string, sendOptions?: SendOptions) => {
        sent.push({ text, sessionKey, options: sendOptions })
      },
    ),
  } as unknown as AssistantStore
  const stored = options.stored ?? {}
  const queue = createMessageQueueStore({
    load: (sessionKey) => stored[sessionKey] ?? [],
    persist: () => undefined,
    stored: () => Object.keys(stored),
  })
  let clock = 1_000
  const timers: { at: number; run: () => void }[] = []
  const dispatcher = startQueueDispatch({
    store,
    queue,
    connected: true,
    now: () => clock,
    schedule: (fire, ms) => {
      const timer = { at: clock + ms, run: fire }
      timers.push(timer)
      return () => timers.splice(timers.indexOf(timer), 1)
    },
  })
  const push = (event: StoreEvent) => {
    state = applyPush(state, event)
    for (const listener of [...listeners]) listener()
  }
  const advance = (ms: number) => {
    clock += ms
    for (const timer of timers.filter((entry) => entry.at <= clock)) {
      timers.splice(timers.indexOf(timer), 1)
      timer.run()
    }
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { store, queue, dispatcher, push, sent, advance, flush }
}

describe('queue dispatch', () => {
  it('sends the next item when the turn ends while another chat is open', async () => {
    const h = harness()
    h.push({ type: 'select-agent', agentId: 'writer' })
    h.push({ type: 'run', run: run('r1', keyA, 'running') })
    h.queue.enqueue(keyA, 'first')
    expect(h.sent).toEqual([])

    h.push({ type: 'run', run: run('r1', keyA, 'done') })
    await h.flush()

    expect(h.sent.map((entry) => [entry.text, entry.sessionKey])).toEqual([['first', keyA]])
    expect(h.sent[0]?.options).toEqual({ keepCompose: true })
    expect(h.queue.get(keyA)).toEqual([])
  })

  it('sends two queued items one after another, one per turn', async () => {
    const h = harness()
    h.push({ type: 'run', run: run('r1', keyA, 'running') })
    h.queue.enqueue(keyA, 'first')
    h.queue.enqueue(keyA, 'second')

    h.push({ type: 'run', run: run('r1', keyA, 'done') })
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first'])

    h.push({ type: 'run', run: run('r2', keyA, 'running') })
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first'])

    h.push({ type: 'run', run: run('r2', keyA, 'done') })
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first', 'second'])
    expect(h.queue.get(keyA)).toEqual([])
  })

  it('sends a queued item once with Send now during a run and holds the rest for the next turn', async () => {
    const h = harness()
    h.push({ type: 'run', run: run('r1', keyA, 'running') })
    const first = h.queue.enqueue(keyA, 'first')
    h.queue.enqueue(keyA, 'second')

    sendQueuedNow(h.store, keyA, first?.id ?? '', h.queue)
    await h.flush()
    expect(h.sent).toEqual([
      { text: 'first', sessionKey: keyA, options: { keepCompose: true, queueMode: 'interrupt' } },
    ])

    h.push({ type: 'run', run: run('r1', keyA, 'aborted') })
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first'])

    h.push({ type: 'run', run: run('r2', keyA, 'running') })
    h.push({ type: 'run', run: run('r2', keyA, 'done') })
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first', 'second'])
  })

  it('resumes a persisted queue after an app reload once the runs are known', async () => {
    const h = harness({
      synced: false,
      stored: { [keyA]: [{ id: 'q1', text: 'left over', files: [] }] },
    })
    await h.flush()
    expect(h.sent).toEqual([])

    h.push({
      type: 'snapshot',
      index: initialState.index,
      runs: [run('r1', keyA, 'running')],
    })
    await h.flush()
    expect(h.sent).toEqual([])

    h.push({ type: 'run', run: run('r1', keyA, 'done') })
    await h.flush()
    expect(h.sent.map((entry) => [entry.text, entry.sessionKey])).toEqual([['left over', keyA]])
  })

  it('does not wait for running Workers, only for the bot’s own turn', async () => {
    const h = harness()
    h.push({ type: 'run', run: run('w1', workerKey, 'running') })
    h.push({ type: 'run', run: run('b1', keyB, 'running') })
    h.queue.enqueue(keyA, 'go')
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['go'])
  })

  it('holds the queue while offline and sends once connected', async () => {
    const h = harness()
    h.dispatcher.setConnected(false)
    h.queue.enqueue(keyA, 'later')
    await h.flush()
    expect(h.sent).toEqual([])

    h.dispatcher.setConnected(true)
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['later'])
  })

  it('moves on when no run follows a delivered item', async () => {
    const h = harness()
    h.queue.enqueue(keyA, 'first')
    h.queue.enqueue(keyA, 'second')
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first'])

    h.advance(QUEUE_SETTLE_MS - 1)
    expect(h.sent.map((entry) => entry.text)).toEqual(['first'])
    h.advance(1)
    await h.flush()
    expect(h.sent.map((entry) => entry.text)).toEqual(['first', 'second'])
  })

  it('stops dispatching after stop', async () => {
    const h = harness()
    h.dispatcher.stop()
    h.queue.enqueue(keyA, 'never')
    await h.flush()
    expect(h.sent).toEqual([])
  })
})
