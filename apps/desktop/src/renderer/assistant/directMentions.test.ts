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
})
