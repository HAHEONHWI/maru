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
    // "s" prefix-matches Scout (displayName), then substring-matches Chief of Staff, Research, Copy Desk, Ops
    const byS = filterMentionMembers(members, 's').map((member) => member.id)
    expect(byS[0]).toBe('research')
    expect(byS).toContain('chief')
    expect(byS).toContain('ops')

    // Prefix on displayName ("copy") beats substring
    expect(filterMentionMembers(members, 'COPY').map((member) => member.id)).toEqual(['writer'])

    // Prefix on id ("res") finds Scout (id: research)
    expect(filterMentionMembers(members, 'res').map((member) => member.id)).toEqual(['research'])

    // Prefix on displayName ("ops") comes before substring ("Copy Desk" contains "op")
    expect(filterMentionMembers(members, 'op').map((member) => member.id)).toEqual([
      'ops',
      'writer',
    ])

    // Substring match inside displayName ("desk")
    expect(filterMentionMembers(members, 'desk').map((member) => member.id)).toEqual(['writer'])

    // No match returns empty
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
})

describe('tokenizeGroupMentions', () => {
  it('highlights known group member mentions by displayName, name, or id', () => {
    expect(tokenizeGroupMentions('Ask @Scout, @Copy Desk, and @chief about it', members)).toEqual([
      { kind: 'text', text: 'Ask ' },
      { kind: 'mention', text: '@Scout', agentId: 'research', displayName: 'Scout' },
      { kind: 'text', text: ', ' },
      { kind: 'mention', text: '@Copy Desk', agentId: 'writer', displayName: 'Copy Desk' },
      { kind: 'text', text: ', and ' },
      { kind: 'mention', text: '@chief', agentId: 'chief', displayName: 'Chief of Staff' },
      { kind: 'text', text: ' about it' },
    ])
  })

  it('highlights repeated mentions of the same member and keeps unknown @words plain', () => {
    expect(tokenizeGroupMentions('@Scout and @unknown then @research again', members)).toEqual([
      { kind: 'mention', text: '@Scout', agentId: 'research', displayName: 'Scout' },
      { kind: 'text', text: ' and @unknown then ' },
      { kind: 'mention', text: '@research', agentId: 'research', displayName: 'Scout' },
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
      { kind: 'mention', text: '@Scout', agentId: 'research', displayName: 'Scout' },
    ])
  })
})
