import { describe, expect, it } from 'vitest'
import {
  isSilentAssistantText,
  projectChatHistory,
  promoteChatFinalMessage,
  readReplyDelivery,
  readSourceReplyFromToolData,
} from './chatDisplay'
import claudeCliHistory from './fixtures/claude-cli-history.json'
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

const REPLY = '**Build is green.**\n\n- tests pass\n- deploy queued'
/** The delivery-mirror copy of REPLY after Gateway whitespace normalisation. */
const MIRRORED = '**Build is green.**\r\n\r\n- tests pass  \n- deploy queued\n\n'

/**
 * A claude-cli turn in message_tool_only mode as the Gateway stores it: the message
 * tool call, the delivery-mirror row persisted before the tool result, the tool
 * result, then a trailing text row that restates the delivered reply.
 */
function claudeCliTurn(opts: { final: boolean; reply: string; tail: string }) {
  const callId = opts.final ? 'toolu_final' : 'toolu_progress'
  return [
    {
      role: 'assistant',
      provider: 'claude-cli',
      content: [
        {
          type: 'toolUse',
          id: callId,
          name: 'mcp__openclaw__message',
          input: { action: 'send', message: opts.reply, final: opts.final },
        },
      ],
      timestamp: 2_100,
      __openclaw: { id: `${callId}-call` },
    },
    {
      role: 'assistant',
      provider: 'openclaw',
      model: 'delivery-mirror',
      content: [{ type: 'text', text: opts.final ? MIRRORED : opts.reply }],
      idempotencyKey: `run-7:message-tool:Zm9vYmFyYmF6:${callId}`,
      openclawDeliveryMirror: {
        kind: 'message-tool-source-reply',
        final: opts.final,
        toolCallId: callId,
        sourceTurnId: 'turn-7',
      },
      timestamp: 2_200,
      __openclaw: { id: `${callId}-mirror` },
    },
    {
      role: 'toolResult',
      toolName: 'mcp__openclaw__message',
      toolCallId: callId,
      content: [{ type: 'text', text: 'Sent visible reply to the current conversation.' }],
      timestamp: 2_300,
    },
    {
      role: 'assistant',
      provider: 'claude-cli',
      content: [{ type: 'text', text: opts.tail }],
      timestamp: 2_400,
      __openclaw: { id: `${callId}-tail` },
    },
  ]
}

const question = {
  role: 'user',
  content: [{ type: 'text', text: 'Is the build green?' }],
  timestamp: 2_000,
  __openclaw: { id: 'u7' },
}

describe('reloaded history of a delivered message-tool reply', () => {
  const bubbles = (rows: unknown[]) =>
    parseHistory({ messages: rows })
      .filter((message) => message.role === 'assistant' && !isSilentAssistantText(message.text))
      .map((message) => ({ id: message.id, text: message.text }))

  it('shows a final send once though the mirror text differs and the agent restates it', () => {
    const rows = [question, ...claudeCliTurn({ final: true, reply: REPLY, tail: REPLY })]
    expect(bubbles(rows)).toEqual([{ id: 'toolu_final-mirror', text: MIRRORED }])
  })

  it('drops the trailing summary the Gateway never delivered after a final send', () => {
    const tail = 'I sent the build status above: green, deploy queued.'
    const rows = [question, ...claudeCliTurn({ final: true, reply: REPLY, tail })]
    expect(bubbles(rows).map((bubble) => bubble.id)).toEqual(['toolu_final-mirror'])
  })

  it('keeps a different final text after a progress send', () => {
    const rows = [
      question,
      ...claudeCliTurn({ final: false, reply: 'Checking CI…', tail: 'Build is green.' }),
    ]
    expect(bubbles(rows).map((bubble) => bubble.text)).toEqual(['Checking CI…', 'Build is green.'])
  })
})

describe('readReplyDelivery', () => {
  const mirror = (idempotencyKey: string) => ({
    role: 'assistant',
    provider: 'openclaw',
    model: 'delivery-mirror',
    content: [{ type: 'text', text: 'Build is green.' }],
    idempotencyKey,
  })

  it('reads the tool call id from the message-tool idempotency key', () => {
    expect(readReplyDelivery(mirror('run:7:message-tool:Zm9v:toolu_01'))).toEqual({
      toolCallId: 'toolu_01',
      final: true,
    })
  })

  it('ignores a counter operation id that repeats across runs', () => {
    expect(readReplyDelivery(mirror('run-7:message-tool:Zm9v:3'))?.toolCallId).toBeNull()
  })

  it('reads nothing from an ordinary assistant row', () => {
    expect(readReplyDelivery({ role: 'assistant', content: 'hi' })).toBeNull()
  })
})

/**
 * A claude-cli agent's history, trimmed from a real `sessions.history` dump: rows the
 * Gateway imports from the CLI session (api "anthropic-messages", no transcript
 * position) next to the Gateway's own final row per run (api "cli"), whose text joins
 * every text block of the run. Turn A narrates between tool calls; the next run was
 * started by a system event, so no user row opens it.
 */
describe('claude-cli history with imported rows', () => {
  const rows = claudeCliHistory as Record<string, unknown>[]
  const replies = (history: unknown[]) =>
    parseHistory({ messages: history })
      .filter((message) => message.role === 'assistant')
      .map((message) => message.text)

  it('shows the Gateway final row once and no imported text', () => {
    expect(replies(rows)).toEqual([
      'Interim note between tool calls.\n\nFinal answer of turn A.',
      'Reply to the system event.',
    ])
  })

  it('keeps every imported tool call for the Worked for steps', () => {
    const tools = parseHistory({ messages: rows }).filter((message) => message.role === 'tool')
    expect(tools).toHaveLength(6)
    expect(tools.every((tool) => tool.tool?.output === 'ok')).toBe(true)
  })

  it('falls back to the last imported text when the Gateway final row is missing', () => {
    const withoutFinal = rows.filter(
      (row) => (row.__openclaw as { seq?: number } | undefined)?.seq !== 2684,
    )
    expect(replies(withoutFinal)).toEqual(['Final answer of turn A.', 'Reply to the system event.'])
  })

  it('keeps a silent system-event run hidden', () => {
    const silent = rows.map((row) =>
      JSON.stringify(row.content).includes('Reply to the system event.')
        ? { ...row, content: [{ type: 'text', text: 'NO_REPLY' }] }
        : row,
    )
    expect(replies(silent).filter((text) => !isSilentAssistantText(text))).toEqual([
      'Interim note between tool calls.\n\nFinal answer of turn A.',
    ])
  })
})
