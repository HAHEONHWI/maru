import { describe, expect, it } from 'vitest'
import {
  MAX_PAGE_ERRORS,
  MAX_PAGE_ERROR_CHARS,
  createArtifactPageErrors,
  pageErrorKind,
} from './artifactPageErrors'

describe('artifactPageErrors', () => {
  it('keeps errors in the order the page reported them', () => {
    const errors = createArtifactPageErrors()
    errors.add('exception', 'boom')
    errors.add('console', 'second')
    expect(errors.list().map((error) => error.text)).toEqual(['boom', 'second'])
    expect(errors.list().map((error) => error.kind)).toEqual(['exception', 'console'])
  })

  it(`keeps only the newest ${MAX_PAGE_ERRORS} errors`, () => {
    const errors = createArtifactPageErrors()
    for (let index = 0; index < MAX_PAGE_ERRORS + 5; index += 1) {
      errors.add('console', `error ${index}`)
    }
    const list = errors.list()
    expect(list).toHaveLength(MAX_PAGE_ERRORS)
    expect(list[0]?.text).toBe('error 5')
    expect(list.at(-1)?.text).toBe(`error ${MAX_PAGE_ERRORS + 4}`)
  })

  it(`cuts an error to ${MAX_PAGE_ERROR_CHARS} characters`, () => {
    const errors = createArtifactPageErrors()
    errors.add('exception', 'x'.repeat(MAX_PAGE_ERROR_CHARS * 3))
    const [error] = errors.list()
    expect(error?.text).toHaveLength(MAX_PAGE_ERROR_CHARS)
    expect(error?.text.endsWith('…')).toBe(true)
  })

  it('keeps an error that is exactly at the limit unchanged', () => {
    const errors = createArtifactPageErrors()
    const text = 'y'.repeat(MAX_PAGE_ERROR_CHARS)
    errors.add('exception', text)
    expect(errors.list()[0]?.text).toBe(text)
  })

  it('trims an error and ignores one that is only whitespace', () => {
    const errors = createArtifactPageErrors()
    errors.add('console', '  spaced  ')
    errors.add('console', '   \n ')
    expect(errors.list().map((error) => error.text)).toEqual(['spaced'])
  })

  it('clears every error', () => {
    const errors = createArtifactPageErrors()
    errors.add('exception', 'boom')
    errors.add('load', 'Refused to connect')
    errors.clear()
    expect(errors.list()).toEqual([])
  })

  it('names an uncaught exception and an unhandled rejection from the console text', () => {
    expect(pageErrorKind('Uncaught Error: boom')).toBe('exception')
    expect(pageErrorKind('Uncaught (in promise) Error: boom')).toBe('rejection')
    expect(pageErrorKind('Failed to load resource')).toBe('console')
  })
})
