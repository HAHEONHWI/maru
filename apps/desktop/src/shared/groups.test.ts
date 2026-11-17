import { describe, expect, it } from 'vitest'
import {
  groupSessionKey,
  isGroupSessionKey,
  MAX_GROUP_MEMBERS,
  MIN_GROUP_MEMBERS,
  normalizeGroupMembers,
  parseGroupSessionKey,
  slugifyGroupName,
} from './groups'

describe('group session keys', () => {
  it('builds and parses agent:<coordinator>:group-<slug>', () => {
    const key = groupSessionKey('chief', 'research-desk')
    expect(key).toBe('agent:chief:group-research-desk')
    expect(isGroupSessionKey(key)).toBe(true)
    expect(parseGroupSessionKey(key)).toEqual({
      coordinatorId: 'chief',
      slug: 'research-desk',
    })
    expect(isGroupSessionKey('agent:chief:main')).toBe(false)
  })

  it('slugifies names for session keys', () => {
    expect(slugifyGroupName(' Research Desk! ')).toBe('research-desk')
    expect(slugifyGroupName('@@@')).toBe('group')
  })

  it('normalizes members with coordinator first and enforces 2–6', () => {
    expect(normalizeGroupMembers('chief', ['research', 'chief'])).toEqual(['chief', 'research'])
    expect(normalizeGroupMembers('chief', ['chief'])).toBeNull()
    expect(normalizeGroupMembers('chief', ['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBeNull()
    expect(MIN_GROUP_MEMBERS).toBe(2)
    expect(MAX_GROUP_MEMBERS).toBe(6)
  })
})
