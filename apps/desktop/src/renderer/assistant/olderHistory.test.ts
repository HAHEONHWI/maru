import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import { isNearTop, prependOlderMessages } from './olderHistory'

const message = (id: string, text: string, timestamp: number): Message => ({
  id,
  role: 'user',
  text,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
})

describe('prependOlderMessages', () => {
  it('keeps one copy of the message on the page boundary and prefers the row already shown', () => {
    const shown = [message('boundary', 'Already shown', 20), message('newest', 'Newest', 30)]
    const older = [
      message('oldest', 'Oldest', 10),
      message('boundary', 'Stale copy of the boundary', 20),
    ]

    const merged = prependOlderMessages(shown, older)

    expect(merged.map((row) => row.id)).toEqual(['oldest', 'boundary', 'newest'])
    expect(merged.map((row) => row.text)).toEqual(['Oldest', 'Already shown', 'Newest'])
  })

  it('returns the same list when the older page adds nothing', () => {
    const shown = [message('boundary', 'Already shown', 20)]
    expect(prependOlderMessages(shown, [message('boundary', 'Stale', 20)])).toBe(shown)
  })
})

describe('isNearTop', () => {
  it('is true within the threshold and false below it', () => {
    expect(isNearTop(0)).toBe(true)
    expect(isNearTop(96)).toBe(true)
    expect(isNearTop(97)).toBe(false)
  })
})
