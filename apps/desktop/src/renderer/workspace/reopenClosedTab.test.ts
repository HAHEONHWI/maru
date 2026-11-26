import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_LOCATION, sessionKey, type RunId } from '../../shared/runs'
import { createDefaultWorkspaceLayout } from '../../shared/workspace-layout'
import { hasClosedTab, noteTerminalPlace } from './closedTabs'
import { reopenClosedTab } from './reopenClosedTab'
import { createPane, createTabGroup, findPane, listTabGroups, splitPane } from './splitTree'
import {
  closeWorkspacePane,
  getWorkspaceState,
  hydrateWorkspace,
  replacePaneSession,
  resetWorkspaceState,
} from './workspaceStore'

const term = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-a' as RunId })
const fresh = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'shell-b' as RunId })

const KINDS = [
  `terminal:${term}`,
  'artifact:doc:plan',
  'artifact:list',
  'browser:https://example.com/',
]

beforeEach(() => {
  resetWorkspaceState()
})

function tabRefs(): string[] {
  const group = listTabGroups(getWorkspaceState().tree)[0]
  return group ? group.tabs.map((tab) => `${tab.kind}:${tab.ref ?? ''}`) : []
}

function hydrateTabs(): void {
  const chat = createPane('chat', null, 'chat-1')
  const group = createTabGroup(
    [
      createPane('terminal', term, 'term-1'),
      createPane('artifact', 'doc:plan', 'doc-1'),
      createPane('artifact', 'list', 'art-1'),
      createPane('browser', 'https://example.com/', 'web-1'),
    ],
    'term-1',
    'tabs-1',
  )
  hydrateWorkspace(
    createDefaultWorkspaceLayout(splitPane(chat, 'chat-1', 'row', group, 'after')),
    null,
  )
}

describe('reopenClosedTab', () => {
  it('restores each tab kind in place, newest close first', async () => {
    hydrateTabs()
    for (const id of ['web-1', 'art-1', 'doc-1', 'term-1']) closeWorkspacePane(id)
    expect(tabRefs()).toEqual([])

    for (let count = 1; count <= KINDS.length; count += 1) {
      await reopenClosedTab({ terminalAlive: () => 'alive' })
      expect(tabRefs()).toEqual(KINDS.slice(0, count))
    }
    expect(listTabGroups(getWorkspaceState().tree)[0]?.id).toBe('tabs-1')
    expect(hasClosedTab()).toBe(false)
  })

  it('reopens a closed terminal session when it is still alive', async () => {
    hydrateTabs()
    closeWorkspacePane('term-1')
    const openTerminal = async () => true
    await reopenClosedTab({ terminalAlive: () => 'alive', openTerminal })
    expect(tabRefs()[0]).toBe(`terminal:${term}`)
  })

  it('opens a new terminal in the same folder when the session has ended', async () => {
    hydrateTabs()
    noteTerminalPlace(term, { location: LOCAL_LOCATION, folder: '/srv/work' })
    closeWorkspacePane('term-1')
    const places: { location: string; folder: string }[] = []
    await reopenClosedTab({
      terminalAlive: () => 'ended',
      openTerminal: async (place, paneId) => {
        places.push(place)
        replacePaneSession(paneId, fresh)
        return true
      },
    })
    expect(places).toEqual([{ location: LOCAL_LOCATION, folder: '/srv/work' }])
    expect(tabRefs()[0]).toBe(`terminal:${fresh}`)
    const group = listTabGroups(getWorkspaceState().tree)[0]
    expect(group?.tabs[0]?.id).not.toBe('term-1')
    expect(group?.tabs.map((tab) => tab.ref)).toEqual([
      fresh,
      'doc:plan',
      'list',
      'https://example.com/',
    ])
  })

  it('puts the tab back when the new terminal cannot open', async () => {
    hydrateTabs()
    closeWorkspacePane('term-1')
    const id = await reopenClosedTab({
      terminalAlive: () => 'ended',
      openTerminal: async () => false,
    })
    expect(id).toBeNull()
    expect(hasClosedTab()).toBe(true)
    expect(tabRefs().some((ref) => ref.startsWith('terminal:'))).toBe(false)
    await reopenClosedTab({ terminalAlive: () => 'alive' })
    expect(tabRefs()[0]).toBe(`terminal:${term}`)
  })

  it('does not remember a browser pane that is not a tab', () => {
    const chat = createPane('chat', null, 'chat-1')
    const web = createPane('browser', 'https://example.com/', 'web-1')
    hydrateWorkspace(
      createDefaultWorkspaceLayout(splitPane(chat, 'chat-1', 'row', web, 'after')),
      null,
    )
    closeWorkspacePane('web-1')
    expect(hasClosedTab()).toBe(false)
    expect(findPane(getWorkspaceState().tree, 'web-1')).toBeNull()
  })
})
