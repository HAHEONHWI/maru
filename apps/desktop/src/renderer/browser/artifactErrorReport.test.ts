import { describe, expect, it } from 'vitest'
import { createArtifactPageErrors } from './artifactPageErrors'
import { MAX_REPORT_CHARS, MAX_REPORT_ERRORS, artifactErrorReport } from './artifactErrorReport'

function errorsFrom(texts: readonly string[]) {
  const errors = createArtifactPageErrors()
  for (const text of texts) errors.add('exception', text)
  return errors.list()
}

describe('artifactErrorReport', () => {
  it('names the page and lists one error', () => {
    const text = artifactErrorReport('Dashboard', errorsFrom(['boom']))
    expect(text).toBe('The page "Dashboard" reported 1 error.\n1. boom')
  })

  it(`lists at most ${MAX_REPORT_ERRORS} errors, the newest ones`, () => {
    const texts = Array.from({ length: 9 }, (_, index) => `error ${String(index)}`)
    const text = artifactErrorReport('Dashboard', errorsFrom(texts))
    expect(text.split('\n')[0]).toBe('The page "Dashboard" reported 9 errors.')
    expect(text.split('\n').slice(1)).toEqual([
      '1. error 4',
      '2. error 5',
      '3. error 6',
      '4. error 7',
      '5. error 8',
    ])
  })

  it(`cuts the whole text to ${MAX_REPORT_CHARS} characters`, () => {
    const long = Array.from({ length: MAX_REPORT_ERRORS }, () => 'x'.repeat(500))
    const text = artifactErrorReport('Dashboard', errorsFrom(long))
    expect(text).toHaveLength(MAX_REPORT_CHARS)
    expect(text.endsWith('…')).toBe(true)
  })

  it('reports a page that gave no error without a list', () => {
    expect(artifactErrorReport('Page', [])).toBe('The page "Page" reported 0 errors.')
  })
})
