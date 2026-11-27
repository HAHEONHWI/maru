// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

const message = 'What: review the plan\nDue: Friday\nLink: https://example.com/plan'

describe('line breaks in a chat message', () => {
  it('turns each single newline into a line break', () => {
    const { container } = render(<Markdown text={message} breaks />)
    const paragraphs = container.querySelectorAll('p')
    expect(paragraphs).toHaveLength(1)
    expect(paragraphs[0]?.querySelectorAll('br')).toHaveLength(2)
    expect(paragraphs[0]?.textContent).toBe(message)
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/plan')
  })

  it('joins the lines when breaks is off', () => {
    const { container } = render(<Markdown text={message} />)
    expect(container.querySelectorAll('br')).toHaveLength(0)
  })

  it('keeps code blocks and lists as they were', () => {
    const { container } = render(
      <Markdown text={'```\nconst a = 1\nconst b = 2\n```\n\n- one\n- two\n\n`x`'} breaks />,
    )
    expect(container.querySelector('pre code')?.textContent).toBe('const a = 1\nconst b = 2\n')
    expect(container.querySelectorAll('pre br')).toHaveLength(0)
    expect(Array.from(container.querySelectorAll('li')).map((item) => item.textContent)).toEqual([
      'one',
      'two',
    ])
    expect(container.querySelectorAll('br')).toHaveLength(0)
  })
})
