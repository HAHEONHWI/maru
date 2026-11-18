import { describe, expect, it } from 'vitest'
import {
  CHUNK_BUDGET_MS,
  FIRST_ROWS,
  firstMountedKey,
  mountedStart,
  nextChunkRows,
  nextMountedKey,
} from './progressiveRows'

function rows(count: number, dividerAt = -1) {
  return Array.from({ length: count }, (_, index) => ({
    key: `row-${index}`,
    kind: index === dividerAt ? 'new-divider' : 'bubble',
  }))
}

describe('firstMountedKey', () => {
  it('mounts a short thread in one go', () => {
    expect(firstMountedKey(rows(0))).toBeNull()
    expect(firstMountedKey(rows(FIRST_ROWS))).toBeNull()
  })

  it('starts a long thread at its newest rows', () => {
    expect(firstMountedKey(rows(200))).toBe(`row-${200 - FIRST_ROWS}`)
  })

  it('reaches back to a NEW divider that sits above the newest rows', () => {
    expect(firstMountedKey(rows(200, 50))).toBe('row-46')
    expect(firstMountedKey(rows(200, 190))).toBe(`row-${200 - FIRST_ROWS}`)
    expect(firstMountedKey(rows(200, 2))).toBeNull()
  })
})

describe('mountedStart and nextMountedKey', () => {
  it('walks back to the top in chunks', () => {
    const list = rows(200)
    expect(mountedStart(list, 'row-140')).toBe(140)
    expect(nextMountedKey(list, 'row-140', 50)).toBe('row-90')
    expect(nextMountedKey(list, 'row-90', 50)).toBe('row-40')
    expect(nextMountedKey(list, 'row-40', 50)).toBeNull()
    expect(nextMountedKey(list, 'row-40', 40)).toBeNull()
  })

  it('mounts everything when the key is gone or already null', () => {
    const list = rows(200)
    expect(mountedStart(list, null)).toBe(0)
    expect(mountedStart(list, 'replaced')).toBe(0)
    expect(nextMountedKey(list, 'replaced', 10)).toBeNull()
  })

  it('keeps its place when rows are added at either end', () => {
    const list = [{ key: 'older', kind: 'bubble' }, ...rows(200), { key: 'newer', kind: 'bubble' }]
    expect(mountedStart(list, 'row-140')).toBe(141)
  })
})

describe('nextChunkRows', () => {
  it('shrinks a chunk that ran over the budget and grows one that ran under', () => {
    expect(nextChunkRows(20, CHUNK_BUDGET_MS * 2)).toBe(10)
    expect(nextChunkRows(20, CHUNK_BUDGET_MS / 2)).toBe(40)
    expect(nextChunkRows(20, CHUNK_BUDGET_MS)).toBe(20)
  })

  it('stays within its limits', () => {
    expect(nextChunkRows(20, 10_000)).toBe(8)
    expect(nextChunkRows(60, 0.1)).toBe(80)
    expect(nextChunkRows(20, 0)).toBe(40)
  })
})
