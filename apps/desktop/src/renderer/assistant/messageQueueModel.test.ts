import { describe, expect, it } from 'vitest'
import type { QueuedMessage } from '../../shared/assistant'
import { applyQueueAction } from './messageQueueModel'

const items: QueuedMessage[] = [
  { turnId: 'a', messageId: 'ma', text: 'alpha' },
  { turnId: 'b', messageId: 'mb', text: 'bravo' },
  { turnId: 'c', messageId: 'mc', text: 'charlie' },
]

const turns = (list: QueuedMessage[]) => list.map((item) => item.turnId)

describe('applyQueueAction', () => {
  it('edits one turn and keeps the rest', () => {
    const next = applyQueueAction(items, { kind: 'edit', turnId: 'b', text: 'beta' })
    expect(next.map((item) => item.text)).toEqual(['alpha', 'beta', 'charlie'])
  })

  it('takes a turn out of the strip when it is removed or sent now', () => {
    expect(turns(applyQueueAction(items, { kind: 'remove', turnId: 'a' }))).toEqual(['b', 'c'])
    expect(turns(applyQueueAction(items, { kind: 'send-now', turnId: 'c' }))).toEqual(['a', 'b'])
  })

  it('moves a turn to an index and clamps past the end like the server', () => {
    expect(turns(applyQueueAction(items, { kind: 'move', turnId: 'c', index: 0 }))).toEqual([
      'c',
      'a',
      'b',
    ])
    expect(turns(applyQueueAction(items, { kind: 'move', turnId: 'a', index: 99 }))).toEqual([
      'b',
      'c',
      'a',
    ])
  })

  it('leaves the list alone for an unknown turn', () => {
    expect(applyQueueAction(items, { kind: 'move', turnId: 'z', index: 0 })).toEqual(items)
    expect(applyQueueAction(items, { kind: 'remove', turnId: 'z' })).toEqual(items)
  })
})
