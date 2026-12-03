// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientPrefsApi, ClientPrefsSnapshot } from '../../shared/client-prefs'
import { startClientPrefs } from './clientPrefs'
import { loadBotTeams, resetBotTeamsCache } from './teams'
import {
  loadPinnedBots,
  pinBot,
  PINNED_BOTS_KEY,
  resetPinnedBotsCache,
  subscribePinnedBots,
  unpinBot,
} from './pinnedBots'

function fakeApi(initial: ClientPrefsSnapshot) {
  const listeners = new Set<(snapshot: ClientPrefsSnapshot) => void>()
  const api = {
    start: vi.fn<ClientPrefsApi['start']>(async () => initial),
    setPins: vi.fn<ClientPrefsApi['setPins']>(async () => undefined),
    setTeams: vi.fn<ClientPrefsApi['setTeams']>(async () => undefined),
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
  resetPinnedBotsCache()
  resetBotTeamsCache()
}

describe('startClientPrefs', () => {
  beforeEach(reset)
  afterEach(reset)

  it('keeps localStorage behaviour while the server is not synced', async () => {
    window.localStorage.setItem(PINNED_BOTS_KEY, JSON.stringify(['main']))
    const { api } = fakeApi({ synced: false, pins: [], teams: [] })
    const stop = startClientPrefs(api)
    await vi.waitFor(() => expect(api.start).toHaveBeenCalled())

    expect(api.start).toHaveBeenCalledWith({ pins: ['main'], teams: [] })
    pinBot('helper')
    expect(loadPinnedBots()).toEqual(['main', 'helper'])
    expect(window.localStorage.getItem(PINNED_BOTS_KEY)).toBe(JSON.stringify(['main', 'helper']))
    expect(api.setPins).not.toHaveBeenCalled()
    stop()
  })

  it('follows the server and writes through it without touching local copies', async () => {
    window.localStorage.setItem(PINNED_BOTS_KEY, JSON.stringify(['local']))
    const { api, push } = fakeApi({ synced: true, pins: ['main'], teams: [] })
    const pinsChanged = vi.fn()
    subscribePinnedBots(pinsChanged)
    const stop = startClientPrefs(api)
    await vi.waitFor(() => expect(loadPinnedBots()).toEqual(['main']))

    expect(loadBotTeams()).toEqual([])
    pinBot('helper')
    expect(loadPinnedBots()).toEqual(['main', 'helper'])
    expect(api.setPins).toHaveBeenLastCalledWith(['main', 'helper'])
    unpinBot('main')
    expect(api.setPins).toHaveBeenLastCalledWith(['helper'])
    expect(window.localStorage.getItem(PINNED_BOTS_KEY)).toBe(JSON.stringify(['local']))

    push({ synced: true, pins: ['other'], teams: [] })
    expect(loadPinnedBots()).toEqual(['other'])
    expect(loadBotTeams()).toEqual([])
    expect(pinsChanged).toHaveBeenCalled()

    push({ synced: false, pins: [], teams: [] })
    expect(loadPinnedBots()).toEqual(['local'])
    pinBot('again')
    expect(window.localStorage.getItem(PINNED_BOTS_KEY)).toBe(JSON.stringify(['local', 'again']))
    stop()
  })
})
