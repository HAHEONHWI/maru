import { describe, expect, it } from 'vitest'
import { findMatches, findStatus, stepMatch, viewportRowForLine, viewportYForLine } from './find'

describe('findMatches', () => {
  it('finds every case-insensitive hit across scrollback and the screen', () => {
    const lines = ['Error: boom', 'ok', 'error again', 'path/Error/file']
    expect(findMatches(lines, 'error')).toEqual([
      { line: 0, column: 0, length: 5 },
      { line: 2, column: 0, length: 5 },
      { line: 3, column: 5, length: 5 },
    ])
  })

  it('ignores blank queries and returns nothing when there is no hit', () => {
    expect(findMatches(['hello'], '   ')).toEqual([])
    expect(findMatches(['hello'], 'xyz')).toEqual([])
  })

  it('advances by the needle length so successive hits do not overlap', () => {
    expect(findMatches(['aaaa'], 'aa')).toEqual([
      { line: 0, column: 0, length: 2 },
      { line: 0, column: 2, length: 2 },
    ])
  })
})

describe('stepMatch', () => {
  it('wraps forward and backward, and starts from the ends', () => {
    expect(stepMatch(0, -1, 1)).toBe(-1)
    expect(stepMatch(3, -1, 1)).toBe(0)
    expect(stepMatch(3, -1, -1)).toBe(2)
    expect(stepMatch(3, 2, 1)).toBe(0)
    expect(stepMatch(3, 0, -1)).toBe(2)
  })
})

describe('findStatus', () => {
  it('announces match counts for screen reader mode', () => {
    expect(findStatus(0, -1, '')).toEqual({ label: '', announcement: '' })
    expect(findStatus(0, -1, 'x')).toEqual({ label: 'No matches', announcement: 'No matches' })
    expect(findStatus(1, 0, 'x')).toEqual({ label: '1 of 1', announcement: '1 match' })
    expect(findStatus(4, 1, 'x')).toEqual({
      label: '2 of 4',
      announcement: 'Match 2 of 4',
    })
  })
})

describe('viewport helpers', () => {
  it('maps absolute buffer lines onto ghostty-web viewportY (0 = bottom)', () => {
    expect(viewportYForLine(100, 0)).toBe(100)
    expect(viewportYForLine(100, 100)).toBe(0)
    expect(viewportYForLine(100, 40)).toBe(60)
  })

  it('converts an absolute line to a viewport row after that scroll', () => {
    const sb = 100
    const y = viewportYForLine(sb, 40)
    expect(viewportRowForLine(sb, 24, 40, y)).toBe(0)
    expect(viewportRowForLine(sb, 24, 110, 0)).toBe(10)
  })
})
