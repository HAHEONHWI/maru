import { describe, expect, it } from 'vitest'
import { conversationMarkdown, exportConversationFile } from './conversationExport'

describe('conversationMarkdown', () => {
  it('writes You and Assistant headings and skips tool rows and blank text', () => {
    const markdown = conversationMarkdown([
      { role: 'user', text: 'Hello' },
      { role: 'tool', text: 'ran a command' },
      { role: 'assistant', text: '  ' },
      { role: 'assistant', text: 'Hi there' },
      { role: 'system', text: 'Noted' },
    ])
    expect(markdown).toBe('## You\n\nHello\n\n## Assistant\n\nHi there\n\n## System\n\nNoted\n')
  })

  it('returns an empty string when nothing can be exported', () => {
    expect(conversationMarkdown([])).toBe('')
    expect(conversationMarkdown([{ role: 'tool', text: 'only a tool' }])).toBe('')
  })
})

describe('exportConversationFile', () => {
  it('does nothing when the documents bridge is missing', async () => {
    expect(await exportConversationFile('conversation', '## You\n\nHello\n')).toBe(false)
  })
})
