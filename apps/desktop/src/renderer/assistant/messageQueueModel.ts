import type { UploadedFile } from './attachmentModel'

export type QueuedMessage = {
  id: string
  text: string
  files: UploadedFile[]
}

export type SessionQueue = QueuedMessage[]

const STORAGE_KEY = 'maru.messageQueue'

type StoredItem = { id: string; text: string }
type StoredQueues = Record<string, StoredItem[]>

function parseStored(raw: string | null): StoredQueues {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    const result: StoredQueues = {}
    for (const [sessionKey, items] of Object.entries(value as Record<string, unknown>)) {
      if (!Array.isArray(items)) continue
      const parsed: StoredItem[] = []
      for (const item of items) {
        if (typeof item !== 'object' || item === null) continue
        const { id, text } = item as Record<string, unknown>
        if (typeof id !== 'string' || typeof text !== 'string') continue
        if (!id || !text.trim()) continue
        parsed.push({ id, text })
      }
      if (parsed.length) result[sessionKey] = parsed
    }
    return result
  } catch {
    return {}
  }
}

function loadAll(): StoredQueues {
  try {
    return parseStored(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return {}
  }
}

function saveAll(queues: StoredQueues): void {
  try {
    if (Object.keys(queues).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY)
      return
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queues))
  } catch {} // oxlint-disable-line no-empty
}

function withoutSession(all: StoredQueues, sessionKey: string): StoredQueues {
  if (!(sessionKey in all)) return all
  return Object.fromEntries(Object.entries(all).filter(([key]) => key !== sessionKey))
}

function persist(sessionKey: string, queue: SessionQueue): void {
  const all = loadAll()
  const stored = queue
    .map(({ id, text }) => ({ id, text: text.trim() }))
    .filter((item) => item.text.length > 0)
  saveAll(stored.length ? { ...all, [sessionKey]: stored } : withoutSession(all, sessionKey))
}

export function storedSessions(): string[] {
  return Object.keys(loadAll())
}

export function loadQueue(sessionKey: string): SessionQueue {
  return (loadAll()[sessionKey] ?? []).map(({ id, text }) => ({ id, text, files: [] }))
}

export function clearQueueStorage(sessionKey: string): void {
  saveAll(withoutSession(loadAll(), sessionKey))
}

let ids = 0

export function mintQueueId(): string {
  return `queue-${Date.now().toString(36)}-${(++ids).toString(36)}`
}

export function enqueue(
  queue: SessionQueue,
  text: string,
  files: UploadedFile[] = [],
  id = mintQueueId(),
): SessionQueue {
  const trimmed = text.trim()
  if (!trimmed && files.length === 0) return queue
  return [...queue, { id, text: trimmed, files }]
}

export function updateText(queue: SessionQueue, id: string, text: string): SessionQueue {
  return queue.map((item) => (item.id === id ? { ...item, text } : item))
}

export function removeItem(queue: SessionQueue, id: string): SessionQueue {
  return queue.filter((item) => item.id !== id)
}

export function reorder(queue: SessionQueue, from: number, to: number): SessionQueue {
  if (from === to) return queue
  if (from < 0 || from >= queue.length || to < 0 || to >= queue.length) return queue
  const next = [...queue]
  const [item] = next.splice(from, 1)
  if (!item) return queue
  next.splice(to, 0, item)
  return next
}

export function moveItem(queue: SessionQueue, id: string, delta: -1 | 1): SessionQueue {
  const from = queue.findIndex((item) => item.id === id)
  if (from < 0) return queue
  return reorder(queue, from, from + delta)
}

export function takeNext(queue: SessionQueue): { next: QueuedMessage; rest: SessionQueue } | null {
  if (queue.length === 0) return null
  const [next, ...rest] = queue
  if (!next) return null
  return { next, rest }
}

export function takeById(
  queue: SessionQueue,
  id: string,
): { item: QueuedMessage; rest: SessionQueue } | null {
  const index = queue.findIndex((entry) => entry.id === id)
  if (index < 0) return null
  const item = queue[index]
  if (!item) return null
  return { item, rest: queue.filter((entry) => entry.id !== id) }
}

type Listener = () => void

export function createMessageQueueStore(options?: {
  load?: (sessionKey: string) => SessionQueue
  persist?: (sessionKey: string, queue: SessionQueue) => void
  stored?: () => string[]
}) {
  const load = options?.load ?? loadQueue
  const write = options?.persist ?? persist
  const stored = options?.stored ?? storedSessions
  const queues = new Map<string, SessionQueue>()
  const listeners = new Set<Listener>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function read(sessionKey: string): SessionQueue {
    let queue = queues.get(sessionKey)
    if (!queue) {
      queue = load(sessionKey)
      queues.set(sessionKey, queue)
    }
    return queue
  }

  function writeQueue(sessionKey: string, before: SessionQueue, after: SessionQueue): void {
    if (after === before) return
    queues.set(sessionKey, after)
    write(sessionKey, after)
    notify()
  }

  return {
    get(sessionKey: string): SessionQueue {
      return read(sessionKey)
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    enqueue(sessionKey: string, text: string, files: UploadedFile[] = []): QueuedMessage | null {
      const before = read(sessionKey)
      const after = enqueue(before, text, files)
      if (after === before) return null
      writeQueue(sessionKey, before, after)
      return after[after.length - 1] ?? null
    },
    updateText(sessionKey: string, id: string, text: string): void {
      const before = read(sessionKey)
      writeQueue(sessionKey, before, updateText(before, id, text))
    },
    remove(sessionKey: string, id: string): void {
      const before = read(sessionKey)
      writeQueue(sessionKey, before, removeItem(before, id))
    },
    move(sessionKey: string, id: string, delta: -1 | 1): void {
      const before = read(sessionKey)
      writeQueue(sessionKey, before, moveItem(before, id, delta))
    },
    reorder(sessionKey: string, from: number, to: number): void {
      const before = read(sessionKey)
      writeQueue(sessionKey, before, reorder(before, from, to))
    },
    takeNext(sessionKey: string): QueuedMessage | null {
      const before = read(sessionKey)
      const taken = takeNext(before)
      if (!taken) return null
      writeQueue(sessionKey, before, taken.rest)
      return taken.next
    },
    takeById(sessionKey: string, id: string): QueuedMessage | null {
      const before = read(sessionKey)
      const taken = takeById(before, id)
      if (!taken) return null
      writeQueue(sessionKey, before, taken.rest)
      return taken.item
    },
    replace(sessionKey: string, queue: SessionQueue): void {
      writeQueue(sessionKey, read(sessionKey), queue)
    },
    sessions(): string[] {
      const keys = new Set(stored())
      for (const [sessionKey, queue] of queues) if (queue.length) keys.add(sessionKey)
      return [...keys]
    },
    reload(): void {
      for (const [sessionKey, before] of queues) {
        const files = new Map(before.map((item) => [item.id, item.files]))
        const loaded = load(sessionKey).map((item) => ({
          ...item,
          files: files.get(item.id) ?? item.files,
        }))
        const unstored = before.filter((item) => !item.text.trim())
        queues.set(sessionKey, [...loaded, ...unstored])
      }
      notify()
    },
  }
}

export type MessageQueueStore = ReturnType<typeof createMessageQueueStore>

export const messageQueueStore = createMessageQueueStore()

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) messageQueueStore.reload()
  })
}
