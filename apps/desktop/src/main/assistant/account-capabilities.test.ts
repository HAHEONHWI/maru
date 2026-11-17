import { describe, expect, it, vi } from 'vitest'
import {
  fetchAccountCapabilities,
  parseSkillsStatus,
  parseToolsCatalog,
} from './account-capabilities'

const CATALOG = {
  agentId: 'chief',
  profiles: [{ id: 'full', label: 'Full' }],
  groups: [
    {
      id: 'fs',
      label: 'Files',
      source: 'core',
      tools: [
        {
          id: 'read',
          label: 'Read',
          description: 'Read a file.',
          source: 'core',
          defaultProfiles: ['full'],
        },
        { label: 'No id', description: '', source: 'core', defaultProfiles: [] },
      ],
    },
    { id: 'empty', label: 'Empty', source: 'plugin', tools: [] },
    { label: 'No id', source: 'core', tools: [] },
  ],
}

describe('parseToolsCatalog', () => {
  it('keeps groups with valid tools and drops malformed rows', () => {
    expect(parseToolsCatalog(CATALOG)).toEqual([
      {
        id: 'fs',
        label: 'Files',
        tools: [{ id: 'read', label: 'Read', description: 'Read a file.' }],
      },
    ])
  })

  it('rejects a reply that is not a catalog', () => {
    expect(parseToolsCatalog({ tools: [] })).toBeNull()
    expect(parseToolsCatalog(null)).toBeNull()
  })
})

describe('parseSkillsStatus', () => {
  it('maps disabled and ineligible skills to quiet states', () => {
    expect(
      parseSkillsStatus({
        workspaceDir: '/tmp/test-box',
        skills: [
          { name: 'summarize', description: 'Summarize text.', eligible: true, disabled: false },
          { name: 'notes', disabled: true, eligible: true },
          { name: 'weather', description: '  ', eligible: false },
          { description: 'nameless' },
          'not a skill',
        ],
      }),
    ).toEqual([
      { name: 'summarize', description: 'Summarize text.', state: 'ready' },
      { name: 'notes', description: null, state: 'disabled' },
      { name: 'weather', description: null, state: 'unavailable' },
    ])
  })

  it('rejects a reply without a skills list', () => {
    expect(parseSkillsStatus({})).toBeNull()
  })
})

describe('fetchAccountCapabilities', () => {
  it('asks for the default bot and keeps one list when the other call fails', async () => {
    const request = vi.fn(async (method: string) => {
      if (method === 'tools.catalog') return CATALOG
      throw new Error('boom')
    })

    const result = await fetchAccountCapabilities({ request }, 'chief')

    expect(request).toHaveBeenCalledWith('tools.catalog', { agentId: 'chief' })
    expect(request).toHaveBeenCalledWith('skills.status', { agentId: 'chief' })
    expect(result.tools).toMatchObject({ ok: true, items: [{ id: 'fs' }] })
    expect(result.skills.ok).toBe(false)
  })

  it('reports an unexpected reply as an error', async () => {
    const result = await fetchAccountCapabilities({ request: async () => ({}) }, null)
    expect(result.tools.ok).toBe(false)
    expect(result.skills.ok).toBe(false)
  })

  it('reports both lists as unavailable while offline', async () => {
    const result = await fetchAccountCapabilities(null, 'chief')
    expect(result.tools.ok).toBe(false)
    expect(result.skills.ok).toBe(false)
  })
})
