/** @vitest-environment jsdom */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { RunStep } from '../../shared/assistant'
import { SearchSuggestions } from './SearchSuggestions'

const HTML =
  '<div class="container"><a class="chip" href="https://www.google.com/search?q=test">test</a></div>'

const step = (id: string, html?: string): RunStep => ({
  id,
  tool: 'web_search',
  title: 'test',
  status: 'done',
  startedAt: 0,
  endedAt: 1,
  input: null,
  output: null,
  ...(html ? { suggestions: { html } } : {}),
})

afterEach(() => {
  cleanup()
})

describe('Search suggestions', () => {
  it('shows the HTML in a frame that runs no script and opens links outside the app', () => {
    render(<SearchSuggestions steps={[step('call-1', HTML)]} />)
    const frame = screen.getByTitle('Google Search suggestions')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame.getAttribute('sandbox')).toBe('allow-popups allow-popups-to-escape-sandbox')
    const page = frame.getAttribute('srcdoc') ?? ''
    expect(page).toContain('<base target="_blank">')
    expect(page.indexOf('<base target="_blank">')).toBeLessThan(page.indexOf(HTML))
    expect(page).toContain(HTML)
  })

  it('shows each set of suggestions once and nothing for steps without them', () => {
    render(
      <SearchSuggestions
        steps={[
          step('call-1', HTML),
          step('call-2'),
          step('call-3', HTML),
          step('call-4', `${HTML}.`),
        ]}
      />,
    )
    expect(screen.getAllByTitle('Google Search suggestions')).toHaveLength(2)
  })
})
