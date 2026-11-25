import { describe, expect, it } from 'vitest'
import { quotePaths, shellQuote } from './shell-quote'

describe('shellQuote', () => {
  it('leaves a plain path bare and quotes spaces and quotes', () => {
    expect(shellQuote('/srv/note.txt')).toBe('/srv/note.txt')
    expect(shellQuote('/srv/my file.txt')).toBe("'/srv/my file.txt'")
    expect(shellQuote("/srv/a'b.txt")).toBe(`'/srv/a'\\''b.txt'`)
  })

  it('joins several paths with spaces', () => {
    expect(quotePaths(['/srv/a.txt', '/srv/my file.txt'])).toBe("/srv/a.txt '/srv/my file.txt'")
    expect(quotePaths(['', '/srv/a.txt'])).toBe('/srv/a.txt')
  })
})
