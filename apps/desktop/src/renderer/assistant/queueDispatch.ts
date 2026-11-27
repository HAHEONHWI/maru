import { useEffect, useRef } from 'react'
import { messageQueueStore, type MessageQueueStore, type QueuedMessage } from './messageQueueModel'
import { selectActiveRun, type AssistantState, type AssistantStore } from './store'

export const QUEUE_SETTLE_MS = 30_000

type Pending = { runs: Set<string>; settledAt: number | null }

export type QueueDispatcher = {
  setConnected(connected: boolean): void
  sendNow(sessionKey: string, id: string): void
  check(): void
  stop(): void
}

type Options = {
  store: AssistantStore
  queue?: MessageQueueStore
  connected?: boolean
  now?: () => number
  schedule?: (run: () => void, ms: number) => () => void
}

const dispatchers = new WeakMap<AssistantStore, QueueDispatcher>()

function sessionRunIds(state: AssistantState, sessionKey: string): Set<string> {
  return new Set(
    Object.values(state.runs)
      .filter((run) => run.sessionKey === sessionKey)
      .map((run) => run.runId),
  )
}

function sawNewRun(state: AssistantState, sessionKey: string, known: Set<string>): boolean {
  return Object.values(state.runs).some(
    (run) => run.sessionKey === sessionKey && !known.has(run.runId),
  )
}

function sending(state: AssistantState, sessionKey: string): boolean {
  return (state.outbox[sessionKey] ?? []).some((entry) => entry.delivery.state === 'sending')
}

function defaultSchedule(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

export function startQueueDispatch({
  store,
  queue = messageQueueStore,
  connected: initiallyConnected = false,
  now = Date.now,
  schedule = defaultSchedule,
}: Options): QueueDispatcher {
  let connected = initiallyConnected
  let stopped = false
  let checking = false
  const pending = new Map<string, Pending>()
  const timers = new Set<() => void>()

  function settle(sessionKey: string, entry: Pending): void {
    if (pending.get(sessionKey) !== entry) return
    entry.settledAt = now()
    const cancel = schedule(() => {
      timers.delete(cancel)
      check()
    }, QUEUE_SETTLE_MS)
    timers.add(cancel)
    check()
  }

  function deliver(sessionKey: string, item: QueuedMessage, options: { interrupt: boolean }): void {
    const entry: Pending = {
      runs: sessionRunIds(store.getState(), sessionKey),
      settledAt: null,
    }
    pending.set(sessionKey, entry)
    void store
      .send(item.text, item.files, sessionKey, {
        keepCompose: true,
        ...(options.interrupt ? { queueMode: 'interrupt' as const } : {}),
      })
      .catch(() => undefined)
      .finally(() => settle(sessionKey, entry))
  }

  function blocked(state: AssistantState, sessionKey: string): boolean {
    const entry = pending.get(sessionKey)
    if (entry) {
      const settled = entry.settledAt !== null && now() - entry.settledAt >= QUEUE_SETTLE_MS
      if (!sawNewRun(state, sessionKey, entry.runs) && !settled) return true
      pending.delete(sessionKey)
    }
    return selectActiveRun(state, sessionKey) !== null || sending(state, sessionKey)
  }

  function check(): void {
    if (stopped || checking) return
    checking = true
    try {
      const state = store.getState()
      for (const sessionKey of [...pending.keys()]) blocked(state, sessionKey)
      if (!connected || !state.synced) return
      for (const sessionKey of queue.sessions()) {
        if (queue.get(sessionKey).length === 0) continue
        if (blocked(store.getState(), sessionKey)) continue
        const next = queue.takeNext(sessionKey)
        if (next) deliver(sessionKey, next, { interrupt: false })
      }
    } finally {
      checking = false
    }
  }

  const offStore = store.subscribe(check)
  const offQueue = queue.subscribe(check)

  const dispatcher: QueueDispatcher = {
    setConnected(next) {
      if (connected === next) return
      connected = next
      check()
    },
    sendNow(sessionKey, id) {
      pending.set(sessionKey, { runs: new Set(), settledAt: null })
      const item = queue.takeById(sessionKey, id)
      if (item) deliver(sessionKey, item, { interrupt: true })
      else pending.delete(sessionKey)
    },
    check,
    stop() {
      stopped = true
      offStore()
      offQueue()
      for (const cancel of timers) cancel()
      timers.clear()
      if (dispatchers.get(store) === dispatcher) dispatchers.delete(store)
    },
  }
  dispatchers.set(store, dispatcher)
  check()
  return dispatcher
}

export function sendQueuedNow(
  store: AssistantStore,
  sessionKey: string,
  id: string,
  queue: MessageQueueStore = messageQueueStore,
): void {
  const dispatcher = dispatchers.get(store)
  if (dispatcher) {
    dispatcher.sendNow(sessionKey, id)
    return
  }
  const item = queue.takeById(sessionKey, id)
  if (item) void store.send(item.text, item.files, sessionKey, { queueMode: 'interrupt' })
}

export function useQueueDispatch(store: AssistantStore, connected: boolean): void {
  const connectedRef = useRef(connected)
  const dispatcher = useRef<QueueDispatcher | null>(null)
  useEffect(() => {
    const started = startQueueDispatch({ store, connected: connectedRef.current })
    dispatcher.current = started
    return () => {
      started.stop()
      dispatcher.current = null
    }
  }, [store])
  useEffect(() => {
    connectedRef.current = connected
    dispatcher.current?.setConnected(connected)
  }, [connected])
}
