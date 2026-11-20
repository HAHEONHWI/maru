// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientPrefsApi, ClientPrefsSnapshot } from '../../shared/client-prefs'
import type { BotGroup } from '../../shared/groups'
import { startClientPrefs } from './clientPrefs'
import {
  BOT_GROUPS_KEY,
  createBotGroup,
  loadBotGroups,
  resetBotGroupsCache,
  subscribeBotGroups,
} from './groups'
import {
  loadPinnedAgents,
  pinAgent,
  PINNED_AGENTS_KEY,
  resetPinnedAgentsCache,
  subscribePinnedAgents,
  unpinAgent,
} from './pinnedAgents'

const serverGroup: BotGroup = {
  id: 'ops',
  name: 'Ops',
  coordinatorId: 'main',
  memberIds: ['main', 'helper'],
  sessionKey: 'agent:main:group-ops',
  createdAt: 1,
  updatedAt: 1,
}

function fakeApi(initial: ClientPrefsSnapshot) {
  const listeners = new Set<(snapshot: ClientPrefsSnapshot) => void>()
  const api = {
    start: vi.fn<ClientPrefsApi['start']>(async () => initial),
    setPins: vi.fn<ClientPrefsApi['setPins']>(async () => undefined),
    setGroups: vi.fn<ClientPrefsApi['setGroups']>(async () => undefined),
    onChange(listener: (snapshot: ClientPrefsSnapshot) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } satisfies ClientPrefsApi
  const push = (snapshot: ClientPrefsSnapshot) => {
    for (const listener of listeners) listener(snapshot)
  }
  return { api, push }
}

function reset() {
  window.localStorage.clear()
  resetPinnedAgentsCache()
  resetBotGroupsCache()
}

describe('startClientPrefs', () => {
  beforeEach(reset)
  afterEach(reset)

  it('keeps localStorage behaviour while the server is not synced', async () => {
    window.localStorage.setItem(PINNED_AGENTS_KEY, JSON.stringify(['main']))
    const { api } = fakeApi({ synced: false, pins: [], groups: [] })
    const stop = startClientPrefs(api)
    await vi.waitFor(() => expect(api.start).toHaveBeenCalled())

    expect(api.start).toHaveBeenCalledWith({ pins: ['main'], groups: [] })
    pinAgent('helper')
    expect(loadPinnedAgents()).toEqual(['main', 'helper'])
    expect(window.localStorage.getItem(PINNED_AGENTS_KEY)).toBe(JSON.stringify(['main', 'helper']))
    expect(api.setPins).not.toHaveBeenCalled()
    stop()
  })

  it('follows the server and writes through it without touching local copies', async () => {
    window.localStorage.setItem(PINNED_AGENTS_KEY, JSON.stringify(['local']))
    const { api, push } = fakeApi({ synced: true, pins: ['main'], groups: [serverGroup] })
    const pinsChanged = vi.fn()
    const groupsChanged = vi.fn()
    subscribePinnedAgents(pinsChanged)
    subscribeBotGroups(groupsChanged)
    const stop = startClientPrefs(api)
    await vi.waitFor(() => expect(loadPinnedAgents()).toEqual(['main']))

    expect(loadBotGroups()).toEqual([serverGroup])
    pinAgent('helper')
    expect(loadPinnedAgents()).toEqual(['main', 'helper'])
    expect(api.setPins).toHaveBeenLastCalledWith(['main', 'helper'])
    unpinAgent('main')
    expect(api.setPins).toHaveBeenLastCalledWith(['helper'])
    const created = createBotGroup({ name: 'Lab', coordinatorId: 'main', memberIds: ['helper'] })
    expect(api.setGroups).toHaveBeenLastCalledWith([serverGroup, created])
    expect(window.localStorage.getItem(PINNED_AGENTS_KEY)).toBe(JSON.stringify(['local']))
    expect(window.localStorage.getItem(BOT_GROUPS_KEY)).toBeNull()

    push({ synced: true, pins: ['other'], groups: [] })
    expect(loadPinnedAgents()).toEqual(['other'])
    expect(loadBotGroups()).toEqual([])
    expect(pinsChanged).toHaveBeenCalled()
    expect(groupsChanged).toHaveBeenCalled()

    push({ synced: false, pins: [], groups: [] })
    expect(loadPinnedAgents()).toEqual(['local'])
    pinAgent('again')
    expect(window.localStorage.getItem(PINNED_AGENTS_KEY)).toBe(JSON.stringify(['local', 'again']))
    stop()
  })
})
