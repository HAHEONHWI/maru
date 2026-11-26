import { describe, expect, it } from 'vitest'
import { cardLine } from './connect-app-line'

describe('cardLine', () => {
  it('folds a description onto one line', () => {
    expect(cardLine('  Read mail\nand   leave replies.  ')).toBe('Read mail and leave replies.')
  })
})
