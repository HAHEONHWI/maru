// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { UploadedFile } from './attachmentModel'
import {
  clearQueueStorage,
  createMessageQueueStore,
  enqueue,
  loadQueue,
  mintQueueId,
  moveItem,
  removeItem,
  reorder,
  takeById,
  takeNext,
  updateText,
} from './messageQueueModel'

function uploadedFile(name: string): UploadedFile {
  return {
    file: new File(['x'], name),
    attachment: { media: 'f'.repeat(64), name, type: 'text/plain', size: 1 },
  }
}

describe('messageQueue reducers', () => {
  it('enqueues trimmed text and skips empty drafts', () => {
    expect(enqueue([], '  hello  ')).toEqual([
      expect.objectContaining({ text: 'hello', files: [] }),
    ])
    expect(enqueue([], '   ')).toEqual([])
    expect(enqueue([], '', [uploadedFile('a.txt')])).toEqual([
      expect.objectContaining({
        text: '',
        files: [
          expect.objectContaining({ attachment: expect.objectContaining({ name: 'a.txt' }) }),
        ],
      }),
    ])
  })

  it('edits, removes, and reorders by index or keyboard delta', () => {
    const a = { id: 'a', text: 'one', files: [] as UploadedFile[] }
    const b = { id: 'b', text: 'two', files: [] as UploadedFile[] }
    const c = { id: 'c', text: 'three', files: [] as UploadedFile[] }
    const queue = [a, b, c]

    expect(updateText(queue, 'b', 'two!')).toEqual([a, { ...b, text: 'two!' }, c])
    expect(removeItem(queue, 'b')).toEqual([a, c])
    expect(reorder(queue, 0, 2).map((item) => item.id)).toEqual(['b', 'c', 'a'])
    expect(moveItem(queue, 'b', -1).map((item) => item.id)).toEqual(['b', 'a', 'c'])
    expect(moveItem(queue, 'a', -1)).toBe(queue)
    expect(reorder(queue, 9, 0)).toBe(queue)
  })

  it('takes the next item or a specific id', () => {
    const queue = [
      { id: 'a', text: 'one', files: [] as UploadedFile[] },
      { id: 'b', text: 'two', files: [] as UploadedFile[] },
    ]
    expect(takeNext(queue)).toEqual({
      next: queue[0],
      rest: [queue[1]],
    })
    expect(takeById(queue, 'b')).toEqual({ item: queue[1], rest: [queue[0]] })
    expect(takeById(queue, 'missing')).toBeNull()
    expect(takeNext([])).toBeNull()
  })

  it('mints distinct ids', () => {
    expect(mintQueueId()).not.toBe(mintQueueId())
  })
})

describe('messageQueue persistence', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    window.localStorage.clear()
  })

  it('persists text per session and drops empty queues', () => {
    const store = createMessageQueueStore()
    store.enqueue('agent:test:main', ' later ')
    store.enqueue('agent:test:main', 'then', [uploadedFile('note.txt')])

    expect(loadQueue('agent:test:main')).toEqual([
      { id: expect.any(String), text: 'later', files: [] },
      { id: expect.any(String), text: 'then', files: [] },
    ])

    const reloaded = createMessageQueueStore()
    const items = reloaded.get('agent:test:main')
    expect(items.map((item) => item.text)).toEqual(['later', 'then'])
    expect(items.every((item) => item.files.length === 0)).toBe(true)

    const [first] = items
    if (!first) throw new Error('expected a queued item')
    reloaded.remove('agent:test:main', first.id)
    reloaded.takeNext('agent:test:main')
    expect(loadQueue('agent:test:main')).toEqual([])
    expect(window.localStorage.getItem('maru.messageQueue')).toBeNull()
  })

  it('ignores corrupt storage and clears a session', () => {
    window.localStorage.setItem('maru.messageQueue', '{not-json')
    expect(loadQueue('agent:test:main')).toEqual([])

    window.localStorage.setItem(
      'maru.messageQueue',
      JSON.stringify({ 'agent:test:main': [{ id: '1', text: 'keep' }] }),
    )
    clearQueueStorage('agent:test:main')
    expect(loadQueue('agent:test:main')).toEqual([])
  })

  it('notifies subscribers when the queue changes', () => {
    const store = createMessageQueueStore({
      load: () => [],
      persist: () => undefined,
    })
    let ticks = 0
    const stop = store.subscribe(() => {
      ticks += 1
    })
    store.enqueue('s', 'a')
    const first = store.get('s')[0]
    if (!first) throw new Error('expected queued item')
    store.move('s', first.id, 1)
    store.updateText('s', first.id, 'b')
    store.remove('s', first.id)
    stop()
    store.enqueue('s', 'c')
    expect(ticks).toBe(3)
  })

  it('lists stored and in-memory sessions that hold items', () => {
    window.localStorage.setItem(
      'maru.messageQueue',
      JSON.stringify({ 'agent:test:main': [{ id: '1', text: 'stored' }] }),
    )
    const store = createMessageQueueStore()
    store.enqueue('agent:other:main', '', [uploadedFile('a.txt')])
    store.enqueue('agent:empty:main', 'gone')
    store.takeNext('agent:empty:main')
    expect(store.sessions().sort()).toEqual(['agent:other:main', 'agent:test:main'])
  })

  it('reloads queues written by another window and keeps local files', () => {
    const store = createMessageQueueStore()
    const file = uploadedFile('a.txt')
    const kept = store.enqueue('agent:test:main', 'mine', [file])
    store.enqueue('agent:test:main', '', [file])
    const stored = JSON.parse(window.localStorage.getItem('maru.messageQueue') ?? '{}') as Record<
      string,
      { id: string; text: string }[]
    >
    window.localStorage.setItem(
      'maru.messageQueue',
      JSON.stringify({
        'agent:test:main': [...(stored['agent:test:main'] ?? []), { id: 'x', text: 'theirs' }],
      }),
    )
    let ticks = 0
    store.subscribe(() => {
      ticks += 1
    })
    store.reload()
    const items = store.get('agent:test:main')
    expect(items.map((item) => item.text)).toEqual(['mine', 'theirs', ''])
    expect(items[0]?.id).toBe(kept?.id)
    expect(items[0]?.files).toEqual([file])
    expect(ticks).toBe(1)
  })
})
