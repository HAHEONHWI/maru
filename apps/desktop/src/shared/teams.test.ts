import { describe, expect, it } from 'vitest'
import type { Message } from './assistant'
import { mergeTeamThread, namedMembers, parseSaveTeamInput, teamSessionKey } from './teams'

const ROSTER = [
  { id: 'lead', name: 'Lead' },
  { id: 'scout', name: 'Scout' },
  { id: 'data', name: 'Data' },
  { id: 'data-bot', name: 'Data Bot' },
]

function row(id: string, role: Message['role'], text: string, at: number): Message {
  return { id, role, text, timestamp: at, attachments: [], error: false, tool: null }
}

describe('namedMembers', () => {
  it('reads @id and @name outside a word, in order', () => {
    expect(namedMembers('@scout and @Lead, look', ROSTER)).toEqual(['scout', 'lead'])
  })

  it('takes the longest name', () => {
    expect(namedMembers('@data bot please', ROSTER)).toEqual(['data-bot'])
  })

  it('reads a leading name only before a comma or colon', () => {
    expect(namedMembers('Scout, check this', ROSTER)).toEqual(['scout'])
    expect(namedMembers('Scout: check this', ROSTER)).toEqual(['scout'])
    expect(namedMembers('Scout checks this', ROSTER)).toEqual([])
  })

  it('names nobody from an email, a quoted line, or an unknown name', () => {
    expect(namedMembers('mail me@scout.example', ROSTER)).toEqual([])
    expect(namedMembers('> @scout said\nthanks', ROSTER)).toEqual([])
    expect(namedMembers('@nobody hi', ROSTER)).toEqual([])
  })
})

describe('mergeTeamThread', () => {
  const team = {
    sessionKey: teamSessionKey('lead', 'desk'),
    coordinatorId: 'lead',
    memberIds: ['lead', 'scout', 'data'],
  }

  it('shows the leader answer and a named member answer from its own main', () => {
    const thread = mergeTeamThread({
      team,
      members: ROSTER,
      teamMessages: [row('t1', 'user', 'Status?', 1000), row('t2', 'assistant', 'All good.', 2000)],
      memberMessages: {
        scout: [
          row('s0', 'user', 'a private question', 500),
          row('s1', 'assistant', 'private answer', 600),
          row('s2', 'user', '@scout find the logs', 3000),
          row('s3', 'assistant', 'Found them.', 4000),
        ],
      },
    })
    expect(
      thread.map((entry) => [entry.message.id, entry.speakerAgentId, entry.sessionKey]),
    ).toEqual([
      ['t1', null, team.sessionKey],
      ['t2', 'lead', team.sessionKey],
      ['s2', null, 'agent:scout:main'],
      ['s3', 'scout', 'agent:scout:main'],
    ])
  })

  it('shows a post that names two members once, with both answers', () => {
    const thread = mergeTeamThread({
      team,
      members: ROSTER,
      teamMessages: [],
      memberMessages: {
        scout: [
          row('s1', 'user', '@scout @data go', 1000),
          row('s2', 'assistant', 'Scout on it.', 2000),
        ],
        data: [
          row('d1', 'user', '@scout @data go', 1001),
          row('d2', 'assistant', 'Data on it.', 3000),
        ],
      },
    })
    expect(thread.map((entry) => [entry.message.id, entry.speakerAgentId, entry.postId])).toEqual([
      ['s1', null, 's1'],
      ['s2', 'scout', 's1'],
      ['d2', 'data', 's1'],
    ])
  })
})

describe('parseSaveTeamInput', () => {
  it('accepts a team and refuses a bad one', () => {
    const input = {
      id: 'desk',
      name: ' Desk ',
      coordinatorId: 'lead',
      memberIds: ['lead', 'scout'],
    }
    expect(parseSaveTeamInput(input)).toEqual({ ...input, name: 'Desk' })
    expect(parseSaveTeamInput({ ...input, memberIds: [1] })).toBeNull()
    expect(parseSaveTeamInput({ ...input, name: '' })).toBeNull()
  })
})

describe('teamSessionKey', () => {
  it('nests a plain conversation id under the leader', () => {
    expect(teamSessionKey('lead', 'desk')).toBe('agent:lead:group-desk')
  })

  it('keeps an imported Gateway team key as the session key', () => {
    expect(teamSessionKey('lead', 'agent:lead:group-desk')).toBe('agent:lead:group-desk')
    expect(teamSessionKey('scout', 'agent:lead:group-desk')).toBe(
      'agent:scout:group-agent:lead:group-desk',
    )
  })
})
