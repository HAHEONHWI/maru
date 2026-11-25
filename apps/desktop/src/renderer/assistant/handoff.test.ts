import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import { buildTimeline } from './timeline'

const now = new Date(2026, 10, 15, 18, 0).getTime()

function message(extra: Partial<Message> & Pick<Message, 'id' | 'role' | 'text'>): Message {
  return {
    timestamp: now,
    attachments: [],
    error: false,
    tool: null,
    ...extra,
  }
}

describe('direct handoff rows', () => {
  it('shows the brief as an expandable handoff row', () => {
    const items = buildTimeline({
      entries: [
        {
          message: message({
            id: 'handed',
            role: 'system',
            text: 'Handed to Scout',
            handoff: {
              bot: 'scout',
              name: 'Scout',
              brief: 'What to do:\ncheck the dock',
              conversation: 'conv-scout',
            },
          }),
          delivery: { state: 'delivered' },
        },
      ],
      firstUnreadId: null,
      runs: [],
      draft: null,
      subagents: [],
      now,
    })
    const row = items.find((item) => item.kind === 'system-event')
    expect(row).toMatchObject({
      kind: 'system-event',
      event: {
        kind: 'handoff',
        label: 'Handed to Scout',
        rawText: 'What to do:\ncheck the dock',
        sourceAgentId: 'scout',
      },
    })
  })

  it('shows the linked reply as its own card', () => {
    const items = buildTimeline({
      entries: [
        {
          message: message({
            id: 'reply',
            role: 'assistant',
            text: 'shipped the draft',
            handoffReply: { bot: 'scout', name: 'Scout', conversation: 'conv-scout' },
          }),
          delivery: { state: 'delivered' },
        },
      ],
      firstUnreadId: null,
      runs: [],
      draft: null,
      subagents: [],
      now,
    })
    expect(items.find((item) => item.kind === 'handoff-card')).toMatchObject({
      kind: 'handoff-card',
      message: { id: 'reply', text: 'shipped the draft' },
    })
    expect(items.some((item) => item.kind === 'briefing-card')).toBe(false)
  })
})
