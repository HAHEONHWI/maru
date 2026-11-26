import { describe, expect, it } from 'vitest'
import { directMentionMembers } from './directMentions'

describe('directMentionMembers', () => {
  it('lists every other bot and uses the appearance name', () => {
    const members = directMentionMembers(
      [
        { id: 'lead', name: 'Lead' },
        { id: 'scout', name: 'Scout' },
        { id: 'ada', name: 'Ada' },
      ],
      'lead',
      { scout: { displayName: 'Field Scout' } },
    )
    expect(members).toEqual([
      { id: 'scout', name: 'Scout', displayName: 'Field Scout' },
      { id: 'ada', name: 'Ada', displayName: 'Ada' },
    ])
  })

  it('uses the bot name when the id is a UUID', () => {
    const id = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const members = directMentionMembers(
      [
        { id: 'lead', name: 'Lead' },
        { id, name: 'Field Notes' },
      ],
      'lead',
      { [id]: { displayName: 'Notes' } },
    )
    expect(members).toEqual([{ id, name: 'Field Notes', displayName: 'Notes' }])
  })

  it('does not use a UUID stored as the name', () => {
    const id = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const members = directMentionMembers(
      [
        { id: 'lead', name: 'Lead' },
        { id, name: id },
      ],
      'lead',
      {},
    )
    expect(members[0]?.displayName).toBe('another bot')
    expect(members[0]?.displayName).not.toContain(id)
  })
})
