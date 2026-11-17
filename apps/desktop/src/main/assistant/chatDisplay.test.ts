import { describe, expect, it } from 'vitest'
import {
  isSilentAssistantText,
  projectChatHistory,
  promoteChatFinalMessage,
  readSourceReplyFromToolData,
} from './chatDisplay'
import { parseHistory } from './parse'

/** Real-shaped Gateway transcript rows for a routeless message(action=send) turn. */
function messageToolTurn(reply: string) {
  return [
    {
      role: 'user',
      content: [{ type: 'text', text: 'Ship status?' }],
      timestamp: 1_000,
      __openclaw: { id: 'u1' },
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: 'call-message-1',
          name: 'message',
          arguments: { action: 'send', message: reply },
        },
      ],
      timestamp: 1_100,
      __openclaw: { id: 'a-tool' },
    },
    {
      role: 'toolResult',
      toolName: 'message',
      toolCallId: 'call-message-1',
      content: [{ type: 'text', text: JSON.stringify({ ok: true }) }],
      details: {
        ok: true,
        sourceReplySink: 'internal-ui',
        sourceReply: reply,
        sourceReplyRoute: 'current-source',
      },
      timestamp: 1_200,
    },
    {
      role: 'assistant',
      content: [{ type: 'text', text: 'NO_REPLY' }],
      timestamp: 1_300,
      __openclaw: { id: 'a-silent' },
    },
  ]
}

describe('isSilentAssistantText', () => {
  it('hides OpenClaw control acks and empty text', () => {
    expect(isSilentAssistantText('')).toBe(true)
    expect(isSilentAssistantText('  NO_REPLY  ')).toBe(true)
    expect(isSilentAssistantText('HEARTBEAT_OK')).toBe(true)
    expect(isSilentAssistantText('Visible reply sent.')).toBe(true)
    expect(isSilentAssistantText('Deploy finished.')).toBe(false)
  })
})

describe('projectChatHistory', () => {
  it('mirrors a routeless message-tool send and drops the trailing NO_REPLY', () => {
    const projected = projectChatHistory(messageToolTurn('Deploy finished.'))
    const mirrors = projected.filter(
      (row) =>
        typeof row === 'object' &&
        row &&
        (row as { openclawMessageToolMirror?: unknown }).openclawMessageToolMirror,
    ) as Array<Record<string, unknown>>
    expect(mirrors).toHaveLength(1)
    expect(mirrors[0]?.openclawMessageToolMirror).toEqual({
      toolName: 'message',
      toolCallId: 'call-message-1',
    })
    expect(mirrors[0]?.content).toEqual([{ type: 'text', text: 'Deploy finished.' }])
    expect(projected.some((row) => JSON.stringify(row).includes('NO_REPLY'))).toBe(false)
  })

  it('keeps a delivery-mirror assistant as a normal reply and dedupes the message-tool mirror', () => {
    const reply = 'Progress: 3/3 checks green.'
    const projected = projectChatHistory([
      ...messageToolTurn(reply).slice(0, 3),
      {
        role: 'assistant',
        provider: 'openclaw',
        model: 'delivery-mirror',
        content: [{ type: 'text', text: reply }],
        openclawDeliveryMirror: { kind: 'message-tool' },
        timestamp: 1_250,
        __openclaw: { id: 'mirror-1' },
      },
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'NO_REPLY' }],
        timestamp: 1_300,
        __openclaw: { id: 'a-silent' },
      },
    ])
    const texts = projected.flatMap((row) => {
      if (!row || typeof row !== 'object') return []
      const record = row as Record<string, unknown>
      if (record.role !== 'assistant') return []
      const content = record.content
      if (typeof content === 'string') return [content]
      if (!Array.isArray(content)) return []
      return content.flatMap((block) =>
        block && typeof block === 'object' && typeof (block as { text?: string }).text === 'string'
          ? [(block as { text: string }).text]
          : [],
      )
    })
    expect(texts.filter((text) => text === reply)).toHaveLength(1)
    expect(texts).not.toContain('NO_REPLY')
  })

  it('keeps a lone NO_REPLY so briefing quiet detection can see the turn', () => {
    const projected = projectChatHistory([
      {
        role: 'user',
        content: '[cron:job-1 Alert] Check inbox',
        display: false,
        timestamp: 1,
        __openclaw: { id: 'cron-u' },
      },
      {
        role: 'assistant',
        content: 'NO_REPLY',
        timestamp: 2,
        __openclaw: { id: 'cron-a' },
      },
    ])
    expect(projected).toHaveLength(2)
    expect((projected[1] as { content: string }).content).toBe('NO_REPLY')
  })

  it('dedupes identical ordinary assistant text against a delivery-mirror in the same turn', () => {
    const reply = 'Same words twice.'
    const projected = projectChatHistory([
      { role: 'user', content: 'hi', timestamp: 1, __openclaw: { id: 'u' } },
      {
        role: 'assistant',
        content: [{ type: 'text', text: reply }],
        timestamp: 2,
        __openclaw: { id: 'a1' },
      },
      {
        role: 'assistant',
        provider: 'openclaw',
        model: 'delivery-mirror',
        content: [{ type: 'text', text: reply }],
        openclawDeliveryMirror: {},
        timestamp: 3,
        __openclaw: { id: 'a2' },
      },
    ])
    const assistants = projected.filter(
      (row) => typeof row === 'object' && row && (row as { role?: string }).role === 'assistant',
    )
    expect(assistants).toHaveLength(1)
  })
})

describe('parseHistory message-tool fixtures', () => {
  it('surfaces the delivered reply as an ordinary assistant message', () => {
    const messages = parseHistory({ messages: messageToolTurn('Build is green.') })
    expect(messages.map((message) => [message.role, message.text])).toEqual([
      ['user', 'Ship status?'],
      ['tool', ''],
      ['assistant', 'Build is green.'],
    ])
    expect(messages.find((message) => message.text === 'NO_REPLY')).toBeUndefined()
  })

  it('parses a raw delivery-mirror transcript row when the Gateway still returns it', () => {
    const messages = parseHistory({
      messages: [
        { role: 'user', content: 'ping', timestamp: 1, __openclaw: { id: 'u' } },
        {
          role: 'assistant',
          provider: 'openclaw',
          model: 'delivery-mirror',
          api: 'openclaw-transcript',
          content: [{ type: 'text', text: 'pong from mirror' }],
          openclawDeliveryMirror: { channel: 'webchat' },
          timestamp: 2,
          __openclaw: { id: 'm1' },
        },
      ],
    })
    expect(messages).toEqual([
      expect.objectContaining({ id: 'u', role: 'user', text: 'ping' }),
      expect.objectContaining({ id: 'm1', role: 'assistant', text: 'pong from mirror' }),
    ])
  })
})

describe('live helpers', () => {
  it('reads sourceReply from message-tool result details', () => {
    expect(
      readSourceReplyFromToolData({
        name: 'message',
        phase: 'result',
        details: { sourceReply: 'Live source reply', sourceReplySink: 'internal-ui' },
      }),
    ).toBe('Live source reply')
    expect(
      readSourceReplyFromToolData({
        name: 'message',
        phase: 'result',
        details: { sourceReply: 'NO_REPLY' },
      }),
    ).toBeNull()
  })

  it('promotes delivery-mirror chat finals and skips silent ones', () => {
    expect(
      promoteChatFinalMessage({
        role: 'assistant',
        provider: 'openclaw',
        model: 'delivery-mirror',
        content: [{ type: 'text', text: 'Final mirror' }],
      }),
    ).toMatchObject({ model: 'delivery-mirror' })
    expect(
      promoteChatFinalMessage({
        role: 'assistant',
        content: [{ type: 'text', text: 'NO_REPLY' }],
      }),
    ).toBeNull()
    expect(
      promoteChatFinalMessage({
        role: 'assistant',
        content: [{ type: 'text', text: 'Ordinary final' }],
      }),
    ).toBeNull()
  })
})
