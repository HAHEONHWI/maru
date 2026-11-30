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

describe('bold formatting before Korean particles in a chat reply', () => {
  it('renders a punctuated span as bold while leaving the following particle outside', () => {
    const { container } = render(
      <Markdown text={'제목은 **「계획 안내」**이에요. 이쪽은 **표준 강조**예요.'} breaks />,
    )
    expect(Array.from(container.querySelectorAll('strong'), (node) => node.textContent)).toEqual([
      '「계획 안내」',
      '표준 강조',
    ])
    expect(container.querySelector('p')?.textContent).toBe(
      '제목은 「계획 안내」이에요. 이쪽은 표준 강조예요.',
    )
  })

  it('keeps escaped emphasis, code, and links literal', () => {
    const inline = '`**「코드」**예요`'
    const fenced = '```text\n**「예제」**예요\n```'
    const escaped = String.raw`\*\*「별표」\*\*예요`
    const link = '[**「링크」**입니다](https://example.com/plan)'
    const { container } = render(
      <Markdown text={`${escaped} **「제목」**입니다 ${inline} ${link}\n\n${fenced}`} breaks />,
    )
    expect(Array.from(container.querySelectorAll('strong'), (node) => node.textContent)).toEqual([
      '「제목」',
    ])
    expect(container.querySelector('p')?.textContent).toContain('**「별표」**예요')
    expect(container.querySelector('p code')?.textContent).toBe('**「코드」**예요')
    expect(container.querySelector('pre code')?.textContent).toBe('**「예제」**예요\n')
    const anchor = container.querySelector('a')
    expect(anchor?.textContent).toBe('**「링크」**입니다')
    expect(anchor?.getAttribute('href')).toBe('https://example.com/plan')
  })
})
