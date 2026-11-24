// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

describe('tildes in a reply', () => {
  it('keeps a single tilde as text and strikes only a double one', () => {
    const { container } = render(<Markdown text={'3~5 items, 6~9 more, and ~~gone~~'} />)
    const struck = Array.from(container.querySelectorAll('del')).map((node) => node.textContent)
    expect(struck).toEqual(['gone'])
    expect(container.textContent).toContain('3~5 items, 6~9 more')
  })
})
