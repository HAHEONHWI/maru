import { describe, expect, it } from 'vitest'
import type { ServerCatalogPlugin, ServerConnector } from '../../shared/server-connectors'
import { pluginMatchesQuery, visibleApps } from './connect-apps'

function plugin(id: string, change: Partial<ServerCatalogPlugin> = {}): ServerCatalogPlugin {
  const summary = change.summary ?? id
  return {
    id,
    title: id,
    summary,
    version: '1.0.0',
    installed: false,
    icon: id,
    category: 'more',
    developer: 'Maru',
    website: '',
    description: summary,
    recommended: false,
    skills: [],
    connectors: [],
    ...change,
  }
}

const gmail = plugin('gmail', {
  title: 'Gmail',
  category: 'communication',
  description: 'Read mail and leave replies as drafts.',
  recommended: true,
  connectors: [{ id: 'gmail', title: 'Gmail', auth: 'oauth', keyFields: [] }],
})

const calendar = plugin('google-calendar', {
  title: 'Google Calendar',
  category: 'productivity',
  description: 'See the day and add events.',
  recommended: true,
  connectors: [{ id: 'calendar', title: 'Google Calendar', auth: 'oauth', keyFields: [] }],
})

const reminders = plugin('reminders', {
  title: 'Reminders',
  category: 'this-mac',
  connectors: [{ id: 'reminders', title: 'Reminders', auth: 'local', keyFields: [] }],
})

const localNotes: ServerConnector = {
  id: 'notes-local',
  title: 'Notes',
  plugin: 'notes-local',
  transport: 'stdio',
  target: 'notes',
  auth: 'local',
  enabled: true,
  keyFields: [],
  connections: [],
}

describe('connect apps store', () => {
  it('matches a draft search to Gmail and not Google Calendar', () => {
    expect(pluginMatchesQuery(gmail, 'draft')).toBe(true)
    expect(pluginMatchesQuery(calendar, 'draft')).toBe(false)
    const found = visibleApps([gmail, calendar], [], 'all', 'draft')
    expect(found.heading).toBe('Results')
    expect(found.apps.map((item) => item.id)).toEqual(['gmail'])
    expect(found.thisMac).toEqual([])
  })

  it('filters the Communication chip to Gmail', () => {
    const found = visibleApps([gmail, calendar], [], 'communication', '')
    expect(found.heading).toBe('Communication')
    expect(found.apps.map((item) => item.id)).toEqual(['gmail'])
    expect(found.thisMac).toEqual([])
  })

  it('lists This Mac apps and local connectors', () => {
    const found = visibleApps([gmail, reminders], [localNotes], 'this-mac', '')
    expect(found.heading).toBe('This Mac')
    expect(found.apps).toEqual([])
    expect(found.thisMac.map((item) => item.title)).toEqual(['Notes', 'Reminders'])
  })
})
