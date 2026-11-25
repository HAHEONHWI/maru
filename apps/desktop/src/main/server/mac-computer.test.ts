import { describe, expect, it, vi } from 'vitest'
import type { ServerSettingsSource } from './settings'
import { createMacComputerService } from './mac-computer'

const STATUS = JSON.stringify({
  agentDesktop: { installed: true, version: '1.3.1', pinned: true },
  permissions: { accessibility: 'granted', screenRecording: 'denied' },
  aside: { installed: false, version: null },
  asideEnabled: false,
  install: 'npm install -g agent-desktop@1.3.1',
})

function source(connected: boolean): {
  settings: ServerSettingsSource
  call: ReturnType<typeof vi.fn>
} {
  const call = vi.fn(async () => ({
    ok: true,
    text: `${STATUS}\naccessibility granted`,
    approval: 'clear' as const,
    media: null,
    paused: false,
    viewPath: null,
  }))
  return {
    call,
    settings: {
      url: () => 'ws://127.0.0.1:1',
      isConnected: () => connected,
      call: call as ServerSettingsSource['call'],
      onEvent: () => () => undefined,
      onStatusChange: () => () => undefined,
    },
  }
}

describe('mac computer service', () => {
  it('asks the daemon for status and tells the person to connect when the server is down', async () => {
    const offline = source(false)
    const down = await createMacComputerService({
      source: offline.settings,
      newId: () => 'k1',
    }).status()
    expect(down).toEqual({
      ok: false,
      connected: false,
      error: "Connect to this Mac's Maru server.",
    })
    expect(offline.call).not.toHaveBeenCalled()

    const live = source(true)
    const status = await createMacComputerService({
      source: live.settings,
      newId: () => 'k1',
    }).status()
    expect(status.ok).toBe(true)
    if (status.ok) expect(status.permissions.screenRecording).toBe('denied')
    expect(live.call).toHaveBeenCalledWith('desktop.call', {
      bot: 'local',
      name: 'mac_status',
      key: 'k1',
      arguments: {},
    })
  })
})
