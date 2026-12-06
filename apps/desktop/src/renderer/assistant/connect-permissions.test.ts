import { afterEach, describe, expect, it } from 'vitest'
import type { ServerConnectorTool, ServerToolEffect } from '../../shared/server-connectors'
import { setCurrentLanguage } from '../../shared/i18n'
import { effectCounts, permissionSummary, toolGroups } from './connect-permissions'

function tool(name: string, effect: ServerToolEffect): ServerConnectorTool {
  return { name, title: name, description: '', effect, chosen: false }
}

const PARTS = [
  { id: 'mail', title: 'Mail', icon: 'icloud-mail' },
  { id: 'calendar', title: 'Calendar', icon: 'icloud-calendar' },
  { id: 'contacts', title: 'Contacts', icon: 'icloud-contacts' },
]

afterEach(() => {
  setCurrentLanguage('en')
})

describe('permission groups', () => {
  it('puts each tool under the first part named in its name and the rest under the connector', () => {
    const tools = [
      tool('icloud_mail_list_messages', 'read'),
      tool('icloud_calendar_list_events', 'read'),
      tool('icloud_mail_send', 'send'),
      tool('icloud-calendar-delete-event', 'irreversible'),
      tool('icloud_mailboxes_sync', 'write'),
      tool('get_status', 'read'),
    ]
    const groups = toolGroups(tools, PARTS, 'iCloud')
    expect(groups.map((group) => [group.title, group.tools.map((item) => item.name)])).toEqual([
      ['Mail', ['icloud_mail_list_messages', 'icloud_mail_send']],
      ['Calendar', ['icloud_calendar_list_events', 'icloud-calendar-delete-event']],
      ['iCloud', ['icloud_mailboxes_sync', 'get_status']],
    ])
    expect(groups[0]?.counts).toEqual({ read: 1, write: 0, send: 1, irreversible: 0 })
    expect(groups[2]?.counts).toEqual({ read: 1, write: 1, send: 0, irreversible: 0 })
  })

  it('keeps every tool in one group when the app has no parts', () => {
    const tools = [tool('actions_get', 'read'), tool('issue_write', 'write')]
    const groups = toolGroups(tools, [], 'GitHub')
    expect(groups).toHaveLength(1)
    expect(groups[0]?.title).toBe('GitHub')
    expect(groups[0]?.tools).toEqual(tools)
  })
})

describe('permission summary', () => {
  it('counts each effect in order and leaves out the ones with no tool', () => {
    const counts = effectCounts([
      tool('a', 'write'),
      tool('b', 'read'),
      tool('c', 'irreversible'),
      tool('d', 'read'),
    ])
    expect(permissionSummary(counts)).toBe('2 Read, 1 Write, 1 Irreversible')
    expect(permissionSummary({ read: 14, write: 7, send: 2, irreversible: 1 })).toBe(
      '14 Read, 7 Write, 2 Send, 1 Irreversible',
    )
  })

  it('says it in Korean', () => {
    setCurrentLanguage('ko')
    expect(permissionSummary({ read: 3, write: 0, send: 1, irreversible: 0 })).toBe(
      '읽기 3개, 보내기 1개',
    )
  })
})
