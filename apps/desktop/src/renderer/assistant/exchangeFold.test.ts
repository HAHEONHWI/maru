import { describe, expect, it } from 'vitest'
import {
  firstUnreadAfterSeq,
  type Agent,
  type AssistantIndex,
  type Message,
  type Session,
} from '../../shared/assistant'
import type { ConversationItem } from './conversationFeed'
import { foldExchanges, type ExchangeNames } from './exchangeFold'
import { applyPush, initialState, selectTimeline, type StoreEvent } from './store'

const names: ExchangeNames = {
  selfName: 'Writing',
  byId: { research: 'Research', writing: 'Writing' },
}

const exchange = { id: 'ex-1', bots: ['research', 'writing'] }

function message(
  id: string,
  role: Message['role'],
  text: string,
  timestamp: number,
  extra: Partial<Message> = {},
): Message {
  return {
    id,
    role,
    text,
    timestamp,
    attachments: [],
    error: false,
    tool: null,
    ...extra,
  }
}

function bubble(row: Message): ConversationItem {
  return { kind: 'bubble', key: row.id, message: row, delivery: { state: 'delivered' } }
}

function fromResearch(
  id: string,
  text: string,
  timestamp: number,
  rowExchange: NonNullable<Message['exchange']> = exchange,
): ConversationItem {
  const row = message(id, 'user', text, timestamp, {
    exchange: rowExchange,
    provenance: {
      kind: 'inter_session',
      sourceTool: 'bot.message',
      sourceSessionKey: 'agent:research:main',
    },
  })
  return {
    kind: 'system-event',
    key: id,
    message: row,
    event: { kind: 'inter-session', label: 'Message from Research', rawText: text },
  }
}

describe('foldExchanges', () => {
  it('folds one exchange into a closed row and leaves the reply to the person outside', () => {
    const ask = message('ask', 'user', 'How is the launch note going?', 1_000)
    const person = message('person', 'assistant', 'I shortened the draft with Research.', 5_000)
    const items: ConversationItem[] = [
      { kind: 'day-stamp', key: 'stamp-merge-ask', label: 'Today 3:00 PM' },
      bubble(ask),
      { kind: 'day-stamp', key: 'stamp-merge-e1', label: 'Today 3:02 PM' },
      fromResearch('e1', 'Can you check the draft length?', 2_000),
      bubble(message('a1', 'assistant', 'The draft is four pages.', 3_000, { exchange })),
      { kind: 'new-divider', key: 'new-person' },
      bubble(person),
      { kind: 'day-stamp', key: 'stamp-merge-e2', label: 'Today 3:04 PM' },
      fromResearch('e2', 'Please cut the second section.', 4_000),
      bubble(message('a2', 'assistant', 'Cut. It is three pages now.', 4_500, { exchange })),
      bubble(message('empty', 'assistant', '  ', 4_800, { exchange })),
    ]

    const folded = foldExchanges(items, names)
    const row = folded.find((item) => item.kind === 'exchange')
    expect(row).toMatchObject({
      kind: 'exchange',
      key: 'exchange-ex-1',
      label: 'Research ↔ Writing',
      parties: [
        { id: 'research', name: 'Research' },
        { id: 'writing', name: 'Writing' },
      ],
    })
    if (row?.kind !== 'exchange') throw new Error('no exchange row')
    expect(row.lines.map((line) => `${line.sender}: ${line.text}`)).toEqual([
      'Research: Can you check the draft length?',
      'Writing: The draft is four pages.',
      'Research: Please cut the second section.',
      'Writing: Cut. It is three pages now.',
    ])
    expect(folded.filter((item) => item.kind === 'exchange')).toHaveLength(1)
    expect(folded.flatMap((item) => (item.kind === 'bubble' ? [item.message.id] : []))).toEqual([
      'ask',
      'person',
    ])
    expect(folded.flatMap((item) => (item.kind === 'day-stamp' ? [item.key] : []))).toEqual([
      'stamp-merge-ask',
      'stamp-merge-e1',
    ])
    expect(folded.some((item) => item.kind === 'new-divider' && item.key === 'new-person')).toBe(
      true,
    )
    const rowAt = folded.findIndex((item) => item.kind === 'exchange')
    const personAt = folded.findIndex(
      (item) => item.kind === 'bubble' && item.message.id === 'person',
    )
    expect(rowAt).toBeGreaterThan(
      folded.findIndex((item) => item.kind === 'bubble' && item.message.id === 'ask'),
    )
    expect(personAt).toBeGreaterThan(rowAt)
  })

  it('leaves one message as a Message from row and folds the exchange once a reply arrives', () => {
    const solo = { id: 'ex-solo', bots: ['research', 'writing'] }
    const items: ConversationItem[] = [
      { kind: 'day-stamp', key: 'stamp-solo', label: 'Today 3:01 PM' },
      fromResearch('solo', 'The figures need a caption.', 1_500, solo),
      bubble(message('blank', 'assistant', '  ', 1_600, { exchange: solo })),
      bubble(
        message('gone', 'assistant', '   ', 1_700, {
          exchange: { id: 'ex-empty', bots: ['research', 'writing'] },
        }),
      ),
      { kind: 'day-stamp', key: 'stamp-pair', label: 'Today 3:02 PM' },
      fromResearch('e1', 'Can you check the draft length?', 2_000),
      bubble(message('a1', 'assistant', 'The draft is four pages.', 3_000, { exchange })),
    ]

    const folded = foldExchanges(items, names)
    const event = folded.find((item) => item.kind === 'system-event')
    expect(event).toMatchObject({
      kind: 'system-event',
      message: { id: 'solo', text: 'The figures need a caption.' },
      event: {
        kind: 'inter-session',
        label: 'Message from Research',
        rawText: 'The figures need a caption.',
      },
    })
    expect(folded.filter((item) => item.kind === 'exchange')).toHaveLength(1)
    const row = folded.find((item) => item.kind === 'exchange')
    if (row?.kind !== 'exchange') throw new Error('no exchange row')
    expect(row.lines.map((line) => `${line.sender}: ${line.text}`)).toEqual([
      'Research: Can you check the draft length?',
      'Writing: The draft is four pages.',
    ])
    expect(folded.flatMap((item) => (item.kind === 'day-stamp' ? [item.key] : []))).toEqual([
      'stamp-solo',
      'stamp-pair',
    ])
    expect(folded.flatMap((item) => (item.kind === 'bubble' ? [item.message.id] : []))).toEqual([])
  })

  it('does not count an exchange reply as the first unread message', () => {
    const rows = [
      message('u', 'user', 'hi', 1, { seq: 1 }),
      message('bot', 'assistant', 'between bots', 2, { seq: 2, exchange }),
      message('reply', 'assistant', 'for you', 3, { seq: 3 }),
    ]
    expect(firstUnreadAfterSeq(rows, 1)).toBe('reply')
    expect(firstUnreadAfterSeq(rows.slice(0, 2), 1)).toBeNull()
  })
})

describe('selectTimeline exchange fold', () => {
  it('draws one row in the 1:1 chat', () => {
    const agent = (id: string, name: string, isDefault = false): Agent => ({
      id,
      name,
      emoji: null,
      title: null,
      isDefault,
      status: 'idle',
      unread: 0,
      activity: null,
    })
    const session = (key: string, agentId: string): Session => ({
      key,
      agentId,
      title: key,
      preview: '',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    })
    const index: AssistantIndex = {
      server: { kind: 'connected' },
      agents: [agent('writing', 'Writing', true), agent('research', 'Research')],
      sessions: [session('agent:writing:main', 'writing')],
      routines: [],
    }
    const rows = [
      message('ask', 'user', 'How is the launch note going?', 1_000),
      message('e1', 'user', 'Can you check the draft length?', 2_000, {
        exchange,
        provenance: {
          kind: 'inter_session',
          sourceTool: 'bot.message',
          sourceSessionKey: 'agent:research:main',
        },
      }),
      message('a1', 'assistant', 'The draft is four pages.', 3_000, { exchange }),
      message('note', 'assistant', 'I shortened the draft with Research.', 4_000),
    ]
    const events: StoreEvent[] = [
      { type: 'index', index },
      { type: 'select-agent', agentId: 'writing' },
      {
        type: 'transcript',
        sessionKey: 'agent:writing:main',
        transcript: { status: 'ready', messages: rows },
      },
    ]
    const state = events.reduce(applyPush, initialState)
    const items = selectTimeline(state, 5_000)
    const folded = items.filter((item) => item.kind === 'exchange')
    expect(folded).toHaveLength(1)
    expect(folded[0]).toMatchObject({
      label: 'Research ↔ Writing',
      parties: [
        { id: 'research', name: 'Research' },
        { id: 'writing', name: 'Writing' },
      ],
    })
    if (folded[0]?.kind !== 'exchange') throw new Error('no exchange row')
    expect(folded[0].label).not.toContain('·')
    expect(items.flatMap((item) => (item.kind === 'bubble' ? [item.message.text] : []))).toEqual([
      'How is the launch note going?',
      'I shortened the draft with Research.',
    ])
  })

  it('draws one unanswered bot message as a Message from row', () => {
    const agent = (id: string, name: string, isDefault = false): Agent => ({
      id,
      name,
      emoji: null,
      title: null,
      isDefault,
      status: 'idle',
      unread: 0,
      activity: null,
    })
    const session = (key: string, agentId: string): Session => ({
      key,
      agentId,
      title: key,
      preview: '',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    })
    const index: AssistantIndex = {
      server: { kind: 'connected' },
      agents: [agent('writing', 'Writing', true), agent('research', 'Research')],
      sessions: [session('agent:writing:main', 'writing')],
      routines: [],
    }
    const rows = [
      message('ask', 'user', 'How is the launch note going?', 1_000),
      message('solo', 'user', 'The figures need a caption.', 2_000, {
        exchange: { id: 'ex-solo', bots: ['research', 'writing'] },
        provenance: {
          kind: 'inter_session',
          sourceTool: 'bot.message',
          sourceSessionKey: 'agent:research:main',
        },
      }),
    ]
    const events: StoreEvent[] = [
      { type: 'index', index },
      { type: 'select-agent', agentId: 'writing' },
      {
        type: 'transcript',
        sessionKey: 'agent:writing:main',
        transcript: { status: 'ready', messages: rows },
      },
    ]
    const state = events.reduce(applyPush, initialState)
    const items = selectTimeline(state, 5_000)
    expect(items.some((item) => item.kind === 'exchange')).toBe(false)
    const event = items.find((item) => item.kind === 'system-event')
    expect(event).toMatchObject({
      kind: 'system-event',
      message: { text: 'The figures need a caption.' },
      event: { kind: 'inter-session', label: 'Message from research' },
    })
    expect(items.flatMap((item) => (item.kind === 'bubble' ? [item.message.text] : []))).toEqual([
      'How is the launch note going?',
    ])
  })
})

describe('UUID bot names', () => {
  const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'

  function folded(byId: ExchangeNames['byId']) {
    const rowExchange = { id: 'ex-uuid', bots: [uuid, 'writing'] as const }
    const inbound = message('e1', 'user', 'See the note.', 2_000, {
      exchange: rowExchange,
      provenance: {
        kind: 'inter_session',
        sourceTool: 'bot.message',
        sourceSessionKey: `agent:${uuid}:main`,
      },
    })
    const reply = message('a1', 'assistant', 'Noted.', 3_000, { exchange: rowExchange })
    return foldExchanges(
      [
        {
          kind: 'system-event',
          key: 'e1',
          message: inbound,
          event: { kind: 'inter-session', label: `Message from ${uuid}`, rawText: inbound.text },
        },
        bubble(reply),
      ],
      { selfName: 'Writing', byId },
    )
  }

  it('names the exchange from the bot record', () => {
    const row = folded({ [uuid]: 'Field Notes', writing: 'Writing' }).find(
      (item) => item.kind === 'exchange',
    )
    expect(row).toMatchObject({
      label: 'Field Notes ↔ Writing',
      parties: [
        { id: uuid, name: 'Field Notes' },
        { id: 'writing', name: 'Writing' },
      ],
    })
    if (row?.kind !== 'exchange') throw new Error('no exchange row')
    expect(row.lines.map((line) => line.sender)).toEqual(['Field Notes', 'Writing'])
    expect(row.label.includes(uuid)).toBe(false)
  })

  it('says another bot when the record has no name', () => {
    const row = folded({ writing: 'Writing' }).find((item) => item.kind === 'exchange')
    expect(row).toMatchObject({ label: 'another bot ↔ Writing' })
  })
})
