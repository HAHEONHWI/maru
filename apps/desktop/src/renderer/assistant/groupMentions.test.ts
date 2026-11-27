import { describe, expect, it } from 'vitest'
import { parseGroupMentions, routeGroupPost, type GroupMemberName } from '../../shared/groupRouting'
import {
  filterMentionMembers,
  findMentionTrigger,
  formatMentionToken,
  tokenizeGroupMentions,
} from './groupMentions'

const members: GroupMemberName[] = [
  { id: 'chief', name: 'Chief of Staff', displayName: 'Chief of Staff' },
  { id: 'research', name: 'Research', displayName: 'Scout' },
  { id: 'writer', name: 'Writer', displayName: 'Copy Desk' },
  { id: 'ops', name: 'Operations', displayName: 'Ops' },
]

const group = {
  id: 'launch',
  sessionKey: 'agent:chief:group-launch',
  memberIds: members.map((member) => member.id),
}

describe('findMentionTrigger', () => {
  it('opens at the start of input, after whitespace, and after punctuation', () => {
    expect(findMentionTrigger('@', 1)).toEqual({ start: 0, end: 1, query: '' })
    expect(findMentionTrigger('hey @sc', 7)).toEqual({ start: 4, end: 7, query: 'sc' })
    expect(findMentionTrigger('(@wr', 4)).toEqual({ start: 1, end: 4, query: 'wr' })
    expect(findMentionTrigger('line 1\n@ch', 10)).toEqual({ start: 7, end: 10, query: 'ch' })
  })

  it('supports multi-word display name queries and multiple mentions on one line', () => {
    expect(findMentionTrigger('@Copy D', 7)).toEqual({ start: 0, end: 7, query: 'Copy D' })
    expect(findMentionTrigger('@Scout and @wr', 14)).toEqual({
      start: 11,
      end: 14,
      query: 'wr',
    })
  })

  it('ignores email addresses, mid-word @, leading space after @, active ranges, and quoted lines', () => {
    expect(findMentionTrigger('ops@writer', 10)).toBeNull()
    expect(findMentionTrigger('foo@bar', 7)).toBeNull()
    expect(findMentionTrigger('@ 3pm', 5)).toBeNull()
    expect(findMentionTrigger('> @sc', 5)).toBeNull()
    expect(findMentionTrigger('@sc', 1, 3)).toBeNull()
  })
})

describe('filterMentionMembers', () => {
  it('returns all members in order for an empty query', () => {
    expect(filterMentionMembers(members, '').map((member) => member.id)).toEqual([
      'chief',
      'research',
      'writer',
      'ops',
    ])
  })

  it('filters case-insensitively by displayName, name, and id with prefix before substring', () => {
    const byS = filterMentionMembers(members, 's').map((member) => member.id)
    expect(byS[0]).toBe('research')
    expect(byS).toContain('chief')
    expect(byS).toContain('ops')

    expect(filterMentionMembers(members, 'COPY').map((member) => member.id)).toEqual(['writer'])

    expect(filterMentionMembers(members, 'res').map((member) => member.id)).toEqual(['research'])

    expect(filterMentionMembers(members, 'op').map((member) => member.id)).toEqual([
      'ops',
      'writer',
    ])

    expect(filterMentionMembers(members, 'desk').map((member) => member.id)).toEqual(['writer'])

    expect(filterMentionMembers(members, 'zzz')).toEqual([])
  })
})

describe('formatMentionToken', () => {
  it('produces tokens that parseGroupMentions and routeGroupPost route to the exact member', () => {
    for (const member of members) {
      const token = formatMentionToken(member, members)
      expect(token.startsWith('@')).toBe(true)
      const text = `${token} please check this`
      expect(parseGroupMentions(text, members).map((mention) => mention.agentId)).toEqual([
        member.id,
      ])
      expect(routeGroupPost(group, members, text)).toEqual({
        kind: 'direct',
        targets: [{ agentId: member.id, sessionKey: `agent:${member.id}:main` }],
      })
    }
  })

  it('falls back to @id when two members share a display name so routing stays exact', () => {
    const colliding: GroupMemberName[] = [
      { id: 'helper-a', name: 'Helper', displayName: 'Helper' },
      { id: 'helper-b', name: 'Helper', displayName: 'Helper' },
    ]
    for (const member of colliding) {
      const token = formatMentionToken(member, colliding)
      expect(token).toBe(`@${member.id}`)
      expect(parseGroupMentions(`${token} hi`, colliding).map((m) => m.agentId)).toEqual([
        member.id,
      ])
    }
  })

  it('inserts the display name for a UUID id and never the id', () => {
    const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const notes: GroupMemberName = { id: uuid, name: 'Field Notes', displayName: 'Field Notes' }
    const roster = [...members, notes]
    const token = formatMentionToken(notes, roster)
    expect(token).toBe('@Field Notes')
    expect(token).not.toContain(uuid)
    expect(parseGroupMentions(`${token} please`, roster).map((mention) => mention.agentId)).toEqual(
      [uuid],
    )
  })

  it('keeps the display name when two UUID ids share it', () => {
    const first = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const second = 'a1b2c3d4-4c21-4b6e-8a10-222222222222'
    const colliding: GroupMemberName[] = [
      { id: first, name: 'Helper', displayName: 'Helper' },
      { id: second, name: 'Helper', displayName: 'Helper' },
    ]
    const left = colliding[0]
    const right = colliding[1]
    if (!left || !right) throw new Error('missing colliding members')
    expect(formatMentionToken(left, colliding)).toBe('@Helper')
    expect(formatMentionToken(right, colliding)).toBe('@Helper')
    expect(formatMentionToken(left, colliding)).not.toContain(first)
  })
})

describe('tokenizeGroupMentions', () => {
  it('labels a UUID bot by its name', () => {
    const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const roster: GroupMemberName[] = [
      ...members,
      { id: uuid, name: 'Field Notes', displayName: uuid },
    ]
    expect(tokenizeGroupMentions('See @Field Notes today', roster)).toEqual([
      { kind: 'text', text: 'See ' },
      {
        kind: 'mention',
        text: '@Field Notes',
        agentId: uuid,
        displayName: 'Field Notes',
        target: 'agent',
      },
      { kind: 'text', text: ' today' },
    ])
  })

  it('highlights known group member mentions by displayName, name, or id', () => {
    expect(tokenizeGroupMentions('Ask @Scout, @Copy Desk, and @chief about it', members)).toEqual([
      { kind: 'text', text: 'Ask ' },
      {
        kind: 'mention',
        text: '@Scout',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
      { kind: 'text', text: ', ' },
      {
        kind: 'mention',
        text: '@Copy Desk',
        agentId: 'writer',
        displayName: 'Copy Desk',
        target: 'agent',
      },
      { kind: 'text', text: ', and ' },
      {
        kind: 'mention',
        text: '@chief',
        agentId: 'chief',
        displayName: 'Chief of Staff',
        target: 'agent',
      },
      { kind: 'text', text: ' about it' },
    ])
  })

  it('highlights repeated mentions of the same member and keeps unknown @words plain', () => {
    expect(tokenizeGroupMentions('@Scout and @unknown then @research again', members)).toEqual([
      {
        kind: 'mention',
        text: '@Scout',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
      { kind: 'text', text: ' and @unknown then ' },
      {
        kind: 'mention',
        text: '@research',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
      { kind: 'text', text: ' again' },
    ])
  })

  it('keeps emails, partial words, and quoted > lines as plain text', () => {
    expect(
      tokenizeGroupMentions(
        '> @Scout said hi\nmail ops@writer.example.com and @writers and @Scout',
        members,
      ),
    ).toEqual([
      {
        kind: 'text',
        text: '> @Scout said hi\nmail ops@writer.example.com and @writers and ',
      },
      {
        kind: 'mention',
        text: '@Scout',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
    ])
  })

  it('keeps Korean text after a mention, including after a name with a space', () => {
    expect(tokenizeGroupMentions('@Scout 얘 잘 작동하고 있는지 봐줘', members)).toEqual([
      {
        kind: 'mention',
        text: '@Scout',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
      { kind: 'text', text: ' 얘 잘 작동하고 있는지 봐줘' },
    ])
    expect(tokenizeGroupMentions('@Copy Desk 확인해줘, @Copy Desk.', members)).toEqual([
      {
        kind: 'mention',
        text: '@Copy Desk',
        agentId: 'writer',
        displayName: 'Copy Desk',
        target: 'agent',
      },
      { kind: 'text', text: ' 확인해줘, ' },
      {
        kind: 'mention',
        text: '@Copy Desk',
        agentId: 'writer',
        displayName: 'Copy Desk',
        target: 'agent',
      },
      { kind: 'text', text: '.' },
    ])
    // Routing does not read a particle glued to the name as a mention, so neither does the mark.
    expect(tokenizeGroupMentions('@Scout가 봐줘', members)).toEqual([
      { kind: 'text', text: '@Scout가 봐줘' },
    ])
  })

  it('marks team names as team mentions, and a bot wins a tie with a team', () => {
    const teams: GroupMemberName[] = [
      { id: 'team-1', name: 'Launch Crew', displayName: 'Launch Crew' },
      { id: 'team-2', name: 'Scout', displayName: 'Scout' },
    ]
    expect(tokenizeGroupMentions('@Launch Crew 회의, @Scout', members, teams)).toEqual([
      {
        kind: 'mention',
        text: '@Launch Crew',
        agentId: 'team-1',
        displayName: 'Launch Crew',
        target: 'team',
      },
      { kind: 'text', text: ' 회의, ' },
      {
        kind: 'mention',
        text: '@Scout',
        agentId: 'research',
        displayName: 'Scout',
        target: 'agent',
      },
    ])
    expect(tokenizeGroupMentions('@Launch Crew', [], teams)).toHaveLength(1)
  })
})
