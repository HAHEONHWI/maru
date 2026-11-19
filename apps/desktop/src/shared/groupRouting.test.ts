import { describe, expect, it } from 'vitest'
import type { Message } from './assistant'
import {
  mergeGroupThread,
  parseGroupMentions,
  readDirectGroupMarker,
  routeGroupPost,
  withDirectGroupPreamble,
  type GroupMemberName,
} from './groupRouting'

const members: GroupMemberName[] = [
  { id: 'chief', name: 'Chief', displayName: 'Chief' },
  { id: 'research', name: 'Research', displayName: 'Scout' },
  { id: 'writer', name: 'Writer', displayName: 'Copy Desk' },
]

const group = {
  id: 'launch',
  name: 'Launch',
  coordinatorId: 'chief',
  memberIds: ['chief', 'research', 'writer'],
  sessionKey: 'agent:chief:group-launch',
}

function msg(
  id: string,
  role: Message['role'],
  text: string,
  timestamp: number,
  extra: Partial<Message> = {},
): Message {
  return { id, role, text, timestamp, attachments: [], error: false, tool: null, ...extra }
}

const ids = (text: string) => parseGroupMentions(text, members).map((m) => m.agentId)

describe('parseGroupMentions', () => {
  it('reads @id, @display name, and @name, case-insensitively', () => {
    expect(ids('@research look')).toEqual(['research'])
    expect(ids('hey @scout, look')).toEqual(['research'])
    expect(ids('ping @copy desk now')).toEqual(['writer'])
    expect(ids('ping @Writer now')).toEqual(['writer'])
  })

  it('reads a member name at the start of the post', () => {
    expect(parseGroupMentions('Scout, find sources', members)).toEqual([
      { agentId: 'research', index: 0, via: 'leading-name' },
    ])
    expect(ids('  copy desk: tighten this')).toEqual(['writer'])
  })

  it('keeps mention order and drops repeats', () => {
    expect(ids('@writer then @scout then @writer again')).toEqual(['writer', 'research'])
    expect(ids('Scout and @writer')).toEqual(['research', 'writer'])
  })

  it('ignores unknown names, emails, partial words, and names later in the text', () => {
    expect(ids('@nobody help')).toEqual([])
    expect(ids('mail me at ops@writer.example.com')).toEqual([])
    expect(ids('@writers unite')).toEqual([])
    expect(ids('Scouting report please')).toEqual([])
    expect(ids('ask Scout about it')).toEqual([])
  })
})

describe('routeGroupPost', () => {
  it('routes named members to their main chats', () => {
    expect(routeGroupPost(group, members, '@writer and @scout')).toEqual({
      kind: 'direct',
      targets: [
        { agentId: 'writer', sessionKey: 'agent:writer:main' },
        { agentId: 'research', sessionKey: 'agent:research:main' },
      ],
    })
  })

  it('falls back to the coordinator for no or unknown names', () => {
    const coordinator = { kind: 'coordinator', sessionKey: group.sessionKey }
    expect(routeGroupPost(group, members, 'plan the week')).toEqual(coordinator)
    expect(routeGroupPost(group, members, '@nobody plan the week')).toEqual(coordinator)
  })

  it('ignores bots that are not members and names inside a quoted reply', () => {
    const small = { ...group, memberIds: ['chief', 'research'] }
    expect(routeGroupPost(small, members, '@writer hi').kind).toBe('coordinator')
    expect(routeGroupPost(group, members, '> @writer said so\nthoughts?').kind).toBe('coordinator')
  })

  it('routes the coordinator itself to its main chat when named', () => {
    expect(routeGroupPost(group, members, '@chief your view?')).toEqual({
      kind: 'direct',
      targets: [{ agentId: 'chief', sessionKey: 'agent:chief:main' }],
    })
  })
})

describe('direct preamble marker', () => {
  it('round-trips slug, post id, and the user text verbatim', () => {
    const text = withDirectGroupPreamble(group, members, 'p1', '@writer line one\nUser message:\nx')
    expect(readDirectGroupMarker(text)).toEqual({
      slug: 'launch',
      postId: 'p1',
      userText: '@writer line one\nUser message:\nx',
    })
    expect(text).toContain('Copy Desk')
  })

  it('reads nothing from other text', () => {
    expect(readDirectGroupMarker('[Maru group: Launch]\nhello')).toBeNull()
    expect(readDirectGroupMarker('hello')).toBeNull()
  })
})

describe('mergeGroupThread', () => {
  const direct = (postId: string, body: string, slug = 'launch') =>
    withDirectGroupPreamble({ id: slug, name: slug }, members, postId, body)

  it('attributes each direct reply to its author and orders everything by time', () => {
    const thread = mergeGroupThread({
      group,
      groupMessages: [
        msg('g1', 'user', '[Maru group: Launch]\nplan it', 100),
        msg('g2', 'assistant', 'Plan ready.', 200),
      ],
      memberMessages: {
        writer: [
          msg('w0', 'user', 'a private 1:1 question', 50),
          msg('w1', 'assistant', 'private answer', 60),
          msg('w2', 'user', direct('p1', '@writer @scout draft'), 300),
          msg('w3', 'assistant', 'Draft attached.', 500),
        ],
        research: [
          msg('r1', 'user', direct('p1', '@writer @scout draft'), 301),
          msg('r2', 'assistant', 'Sources: three.', 400),
        ],
      },
    })
    expect(thread.map((e) => [e.message.id, e.speakerAgentId, e.source, e.message.text])).toEqual([
      ['g1', null, 'group', '[Maru group: Launch]\nplan it'],
      ['g2', 'chief', 'group', 'Plan ready.'],
      ['w2', null, 'direct', '@writer @scout draft'],
      ['r2', 'research', 'direct', 'Sources: three.'],
      ['w3', 'writer', 'direct', 'Draft attached.'],
    ])
    expect(thread.find((e) => e.message.id === 'r2')).toMatchObject({
      sessionKey: 'agent:research:main',
      postId: 'p1',
    })
  })

  it('shows a post sent to several bots once and skips other groups', () => {
    const thread = mergeGroupThread({
      group,
      groupMessages: [],
      memberMessages: {
        writer: [
          msg('w1', 'user', direct('p1', 'hi both'), 10),
          msg('w2', 'user', direct('p9', 'other group', 'ops'), 20),
          msg('w3', 'assistant', 'not for this group', 30),
        ],
        research: [msg('r1', 'user', direct('p1', 'hi both'), 11)],
      },
    })
    expect(thread.map((e) => e.message.id)).toEqual(['w1'])
  })

  it('drops a relayed copy of a direct reply so it never shows twice', () => {
    const relay = msg(
      'g5',
      'user',
      '[Inter-session message] sourceSession=agent:writer:main\nDraft attached.',
      600,
    )
    const thread = mergeGroupThread({
      group,
      groupMessages: [
        relay,
        msg('g6', 'user', 'a different relayed body', 700, {
          provenance: { kind: 'inter_session', sourceSessionKey: 'agent:writer:main' },
        }),
      ],
      memberMessages: {
        writer: [
          msg('w2', 'user', direct('p1', '@writer draft'), 300),
          msg('w3', 'assistant', 'Draft attached.', 500),
        ],
      },
    })
    expect(thread.map((e) => [e.message.id, e.speakerAgentId])).toEqual([
      ['w2', null],
      ['w3', 'writer'],
      ['g6', 'writer'],
    ])
  })

  it('puts the group session first on equal timestamps', () => {
    const thread = mergeGroupThread({
      group,
      groupMessages: [msg('g1', 'assistant', 'same time', 100)],
      memberMessages: { writer: [msg('w1', 'user', direct('p1', 'x'), 100)] },
    })
    expect(thread.map((e) => e.message.id)).toEqual(['g1', 'w1'])
  })
})
