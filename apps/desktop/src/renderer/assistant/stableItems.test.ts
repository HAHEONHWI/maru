import { describe, expect, it } from 'vitest'
import { reuseItems, reuseList, sameValue } from './stableItems'

const message = { id: 'm1', text: 'hello' }
const step = { id: 's1', status: 'done' }

type Row = { kind: string; key: string; [field: string]: unknown }

function rows(draft: string): Row[] {
  return [
    { kind: 'day-stamp', key: 'stamp:1', label: 'Today 9:00 AM' },
    { kind: 'bubble', key: 'm1', message, delivery: { state: 'delivered' } },
    { kind: 'work', key: 'work:1', work: { state: 'done', steps: [step], subagents: [] } },
    { kind: 'streaming-run', key: 'run:1', run: { runId: 'r1', draft } },
  ]
}

describe('sameValue', () => {
  it('compares rebuilt wrappers by value and their leaves by reference', () => {
    expect(sameValue(rows('a')[1], rows('a')[1])).toBe(true)
    expect(sameValue(rows('a')[2], rows('a')[2])).toBe(true)
    expect(
      sameValue(
        { key: 'm1', message, delivery: { state: 'delivered' } },
        { key: 'm1', message: { ...message }, delivery: { state: 'delivered' } },
        1,
      ),
    ).toBe(false)
  })

  it('sees a changed field, a changed length, and a missing key', () => {
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameValue([1, 2], [1])).toBe(false)
    expect(sameValue({ a: 1 }, { b: 1 })).toBe(false)
    expect(sameValue({ a: undefined }, { b: undefined })).toBe(false)
    expect(sameValue(new Date(0), new Date(0))).toBe(false)
  })
})

describe('reuseItems', () => {
  it('keeps every unchanged row and replaces only the streamed one', () => {
    const before = rows('Hel')
    const after = reuseItems(before, rows('Hello'))
    expect(after).not.toBe(before)
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(after[2]).toBe(before[2])
    expect(after[3]).not.toBe(before[3])
    expect(after[3]).toEqual({
      kind: 'streaming-run',
      key: 'run:1',
      run: { runId: 'r1', draft: 'Hello' },
    })
  })

  it('returns the previous list when nothing changed', () => {
    const before = rows('Hello')
    expect(reuseItems(before, rows('Hello'))).toBe(before)
  })

  it('notices added, removed, and reordered rows', () => {
    const before = rows('Hello')
    const shorter = reuseItems(before, rows('Hello').slice(0, 3))
    expect(shorter).toHaveLength(3)
    expect(shorter[0]).toBe(before[0])
    const next = rows('Hello')
    const swapped = reuseItems(before, [next[1], next[0], next[2], next[3]] as Row[])
    expect(swapped).not.toBe(before)
    expect(swapped[0]).toBe(before[1])
    expect(swapped[1]).toBe(before[0])
  })

  it('replaces a row whose message object changed', () => {
    const before = rows('Hello')
    const next = rows('Hello')
    next[1] = { ...next[1], kind: 'bubble', key: 'm1', message: { ...message, text: 'edited' } }
    const after = reuseItems(before, next)
    expect(after[1]).toBe(next[1])
    expect(after[0]).toBe(before[0])
  })
})

describe('reuseList', () => {
  it('keeps the previous list for equal values', () => {
    const before = ['a', 'b']
    expect(reuseList(before, ['a', 'b'])).toBe(before)
    const next = ['a', 'c']
    expect(reuseList(before, next)).toBe(next)
  })
})
