import { describe, expect, it } from 'vitest'
import { ANNOUNCE_MAX_LINES, newLines } from './screen-reader'

describe('newLines', () => {
  it('announces only lines that were not on screen before, even after a scroll', () => {
    const before = ['$ npm test', 'running 3 tests', '', '']
    const after = ['running 3 tests', 'ok 1', 'ok 2   ', '']
    expect(newLines(before, after)).toEqual(['ok 1', 'ok 2'])
  })

  it('announces the visible screen when there is no previous one', () => {
    expect(newLines([], ['  hello', '', 'world'])).toEqual(['hello', 'world'])
  })

  it('announces nothing for an unchanged screen', () => {
    expect(newLines(['a', 'b'], ['a', 'b'])).toEqual([])
  })

  it('keeps the newest lines when a lot appears at once', () => {
    const screen = Array.from({ length: 30 }, (_, i) => `line ${i}`)
    const announced = newLines([], screen)
    expect(announced).toHaveLength(ANNOUNCE_MAX_LINES)
    expect(announced.at(-1)).toBe('line 29')
  })
})
