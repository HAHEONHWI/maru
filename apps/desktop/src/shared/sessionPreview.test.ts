import { describe, expect, it } from 'vitest'
import type { Message } from './assistant'
import {
  NOTHING_NEW_PREVIEW,
  briefingRunPreview,
  sanitizeSessionPreviewText,
  sessionPreviewFromMessages,
  stripMarkdownForPreview,
} from './sessionPreview'

const at = (n: number) => n

const message = (
  id: string,
  role: Message['role'],
  text: string,
  timestamp: number,
  extra: Partial<Message> = {},
): Message => ({
  id,
  role,
  text,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
  ...extra,
})

describe('sanitizeSessionPreviewText', () => {
  it('replaces cron / wake prompts with Nothing new', () => {
    expect(
      sanitizeSessionPreviewText(
        '[cron:abc maru-brief-new-tasks] maru-brief 스킬을 먼저 읽고 새 할 일을 찾아.',
      ),
    ).toBe(NOTHING_NEW_PREVIEW)
    expect(sanitizeSessionPreviewText('[OpenClaw heartbeat poll]')).toBe(NOTHING_NEW_PREVIEW)
    expect(sanitizeSessionPreviewText('NO_REPLY')).toBe(NOTHING_NEW_PREVIEW)
  })

  it('keeps ordinary assistant snippets and strips light markdown', () => {
    expect(sanitizeSessionPreviewText('**Good morning.** Two meetings.')).toBe(
      'Good morning. Two meetings.',
    )
  })
})

describe('sessionPreviewFromMessages', () => {
  it('uses the latest visible assistant result, not the scheduler prompt', () => {
    const preview = sessionPreviewFromMessages([
      message('cron-u', 'user', '[cron:job-1 Morning briefing] unattended run…', at(1), {
        provenance: {
          kind: 'internal_system',
          sourceTool: 'cron',
          sourcePromptPrefix: '[cron:job-1 Morning briefing]',
          jobId: 'job-1',
        },
        display: false,
      }),
      message(
        'cron-a',
        'assistant',
        '**Calendar clear** this morning.\n\n- standup\n- review',
        at(2),
      ),
    ])
    expect(preview).toBe('Calendar clear this morning.\nstandup')
    expect(preview).not.toMatch(/\[cron:/)
  })

  it('returns Nothing new for quiet NO_REPLY cron turns', () => {
    expect(
      sessionPreviewFromMessages([
        message('u', 'user', '[cron:job-2 Alerts] check mail', at(1), {
          provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'job-2' },
          display: false,
        }),
        message('a', 'assistant', 'NO_REPLY', at(2)),
      ]),
    ).toBe(NOTHING_NEW_PREVIEW)
  })

  it('prefers a message-tool mirror reply over a trailing silent ack', () => {
    expect(
      sessionPreviewFromMessages([
        message('u', 'user', '[cron:job-3 Brief] wake', at(1), {
          provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'job-3' },
          display: false,
        }),
        message('mirror', 'assistant', 'Inbox has two new threads.', at(2)),
        message('silent', 'assistant', 'NO_REPLY', at(3)),
      ]),
    ).toBe('Inbox has two new threads.')
  })

  it('does not treat a real user turn as Nothing new when there is no reply yet', () => {
    expect(sessionPreviewFromMessages([message('u', 'user', 'hello', at(1))])).toBe('')
  })
})

describe('briefingRunPreview', () => {
  it('strips markdown for card list snippets and quiets empty runs', () => {
    expect(briefingRunPreview(message('a', 'assistant', '**Hi** there', at(1)), false)).toBe(
      'Hi there',
    )
    expect(briefingRunPreview(null, true)).toBe(NOTHING_NEW_PREVIEW)
  })
})

describe('stripMarkdownForPreview', () => {
  it('removes fences, links, and emphasis', () => {
    expect(stripMarkdownForPreview('See [docs](https://example.com) and `code`.')).toBe(
      'See docs and code.',
    )
  })
})
