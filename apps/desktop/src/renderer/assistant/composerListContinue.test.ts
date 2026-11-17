import { describe, expect, it } from 'vitest'
import { continueComposerList } from './composerListContinue'

function apply(value: string, cursor: number, end = cursor) {
  const edit = continueComposerList(value, cursor, end)
  if (!edit) return null
  const next = value.slice(0, edit.start) + edit.text + value.slice(edit.end)
  return { next, cursor: edit.start + edit.text.length, edit }
}

describe('continueComposerList', () => {
  it('continues ordered lists and keeps delimiter style and indent', () => {
    expect(apply('1. text', 7)).toEqual({
      next: '1. text\n2. ',
      cursor: 11,
      edit: { start: 7, end: 7, text: '\n2. ' },
    })
    expect(apply('1) text', 7)?.next).toBe('1) text\n2) ')
    expect(apply('  3. item', 9)?.next).toBe('  3. item\n  4. ')
    expect(apply('9. last', 7)?.next).toBe('9. last\n10. ')
  })

  it('continues -, *, and + bullets with the same marker', () => {
    expect(apply('- a', 3)?.next).toBe('- a\n- ')
    expect(apply('* a', 3)?.next).toBe('* a\n* ')
    expect(apply('+ a', 3)?.next).toBe('+ a\n+ ')
    expect(apply('\t- a', 4)?.next).toBe('\t- a\n\t- ')
  })

  it('continues task items as unchecked with the same bullet', () => {
    expect(apply('- [ ] todo', 10)?.next).toBe('- [ ] todo\n- [ ] ')
    expect(apply('* [x] done', 10)?.next).toBe('* [x] done\n* [ ] ')
    expect(apply('+ [X] done', 10)?.next).toBe('+ [X] done\n+ [ ] ')
  })

  it('splits mid-item so the second half gets the next marker', () => {
    // "1. hello" — caret after "he" is index 5; "- abc" after "a" is 3; task after "a" is 7.
    expect(apply('1. hello', 5)?.next).toBe('1. he\n2. llo')
    expect(apply('- abc', 3)?.next).toBe('- a\n- bc')
    expect(apply('- [ ] ab', 7)?.next).toBe('- [ ] a\n- [ ] b')
  })

  it('exits on an empty item and leaves a blank line', () => {
    expect(apply('1. ', 3)).toEqual({
      next: '',
      cursor: 0,
      edit: { start: 0, end: 3, text: '' },
    })
    expect(apply('1. foo\n2. ', 10)?.next).toBe('1. foo\n')
    expect(apply('- ', 2)?.next).toBe('')
    expect(apply('- [ ] ', 6)?.next).toBe('')
    expect(apply('1. foo\n2.   ', 12)?.next).toBe('1. foo\n')
  })

  it('ignores non-list lines, caret inside the marker, and selections', () => {
    expect(continueComposerList('plain', 5)).toBeNull()
    expect(continueComposerList('1.text', 6)).toBeNull()
    expect(continueComposerList('1. text', 1)).toBeNull()
    expect(continueComposerList('1. text', 2, 4)).toBeNull()
    expect(continueComposerList('note: 1. not a list', 19)).toBeNull()
  })
})
