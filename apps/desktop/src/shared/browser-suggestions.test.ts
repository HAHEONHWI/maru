import { describe, expect, it } from 'vitest'
import type { BrowserHistoryEntry } from './browser'
import { BROWSER_SUGGESTION_MAX, rankSuggestions } from './browser-suggestions'

const entry = (
  url: string,
  title: string,
  visitCount: number,
  lastVisit: number,
): BrowserHistoryEntry => ({ url, title, visitCount, lastVisit })

describe('rankSuggestions', () => {
  const history = [
    entry('https://example.com/', 'Example', 2, 100),
    entry('https://docs.example.com/guide', 'Guide', 5, 200),
    entry('https://other.test/', 'Other site', 1, 50),
    entry('https://news.example.com/', 'Example News', 10, 300),
  ]

  it('lists recent history when the query is empty', () => {
    const rows = rankSuggestions('', history)
    expect(rows).toHaveLength(4)
    expect(rows.map((row) => (row.kind === 'history' ? row.url : ''))).toEqual([
      'https://news.example.com/',
      'https://docs.example.com/guide',
      'https://example.com/',
      'https://other.test/',
    ])
  })

  it('ranks host prefix above URL prefix above title, then visits and recency', () => {
    const rows = rankSuggestions('example', [
      entry('https://zzz.example.com/', 'Nope', 1, 1),
      entry('https://example.com/', 'Home', 2, 10),
      entry('https://example.org/', 'Org', 9, 5),
      entry('https://alpha.test/example-path', 'Alpha', 1, 1),
      entry('https://beta.test/', 'About example', 20, 100),
    ])
    const kinds = rows.map((row) => (row.kind === 'history' ? `history:${row.match}` : row.kind))
    expect(kinds.slice(0, 3)).toEqual(['history:host', 'history:host', 'history:url'])
    expect(rows.slice(0, 3).map((row) => (row.kind === 'history' ? row.url : ''))).toEqual([
      'https://example.org/',
      'https://example.com/',
      'https://alpha.test/example-path',
    ])
    expect(kinds).toContain('search')
    // Title matches are weaker than Search; with TLD guesses they may fall off the cap of 8.
    const titleIndex = kinds.indexOf('history:title')
    if (titleIndex >= 0) {
      expect(titleIndex).toBeGreaterThan(kinds.indexOf('search'))
    }
  })

  it('adds TLD guesses and a search row for a bare word', () => {
    const rows = rankSuggestions('maru', [])
    expect(rows.map((row) => row.kind)).toEqual([
      'navigate',
      'navigate',
      'navigate',
      'navigate',
      'search',
    ])
    expect(rows.filter((row) => row.kind === 'navigate').map((row) => row.label)).toEqual([
      'maru.com',
      'maru.net',
      'maru.org',
      'maru.io',
    ])
    expect(rows.at(-1)).toMatchObject({
      kind: 'search',
      query: 'maru',
      url: 'https://www.google.com/search?q=maru',
    })
  })

  it('caps results at 8 and puts weaker title matches after search', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      entry(`https://host${i}.com/`, `Title ${i}`, 1, i),
    )
    const strong = rankSuggestions('host', many)
    expect(strong.length).toBe(BROWSER_SUGGESTION_MAX)

    const withTitle = rankSuggestions('unique title', [
      entry('https://a.test/', 'unique title here', 1, 1),
    ])
    expect(withTitle.map((row) => row.kind)).toEqual(['search', 'history'])
    expect(withTitle[1]).toMatchObject({
      kind: 'history',
      match: 'title',
      title: 'unique title here',
    })
  })

  it('does not guess TLDs when the query already has a dot or spaces', () => {
    expect(rankSuggestions('foo.bar', []).every((row) => row.kind !== 'navigate')).toBe(true)
    expect(rankSuggestions('foo bar', []).map((row) => row.kind)).toEqual(['search'])
  })
})
