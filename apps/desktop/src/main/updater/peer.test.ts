import { describe, expect, it, vi } from 'vitest'
import type { MaruServerService } from '../server/service'
import { maruServerPeer } from './peer'

const listed = [
  { id: 'p', name: 'primary', kind: 'primary', revoked: false, state: 'online', version: '0.2.0' },
  {
    id: 'j1',
    name: 'Test Mac',
    kind: 'joined',
    revoked: false,
    state: 'offline',
    lastSeenAt: '2026-01-01T10:00:00.000Z',
    version: '0.1.0',
  },
  { id: 'j2', name: 'Old Box', kind: 'joined', revoked: false, state: 'online', lastSeenAt: null },
  { id: 'j3', name: 'Gone', kind: 'joined', revoked: true, state: 'offline', version: '0.1.0' },
]

function server(kind: 'connected' | 'off') {
  const call = vi.fn(async (method: string) => {
    if (method === 'app.version') return { version: '0.2.0', minDesktop: '0.1.0' }
    if (method === 'device.list') return { devices: listed }
    return { from: '0.2.0', to: '0.3.0' }
  })
  const view = () => ({ reach: null, status: { kind } })
  return { call, view } as unknown as Pick<MaruServerService, 'view' | 'call'> & {
    call: typeof call
  }
}

describe('maruServerPeer', () => {
  it('reads the version only from a connected server', async () => {
    await expect(maruServerPeer(server('off'), '0.3.0').version()).resolves.toBeNull()
    const live = server('connected')
    await expect(maruServerPeer(live, '0.3.0').version()).resolves.toBe('0.2.0')
    expect(live.call).toHaveBeenCalledWith('app.version', {
      version: '0.3.0',
      minServer: expect.any(String),
    })
  })

  it('lists joined devices that report a version, offline ones included', async () => {
    await expect(maruServerPeer(server('off'), '0.3.0').devices()).resolves.toEqual([])
    await expect(maruServerPeer(server('connected'), '0.3.0').devices()).resolves.toEqual([
      {
        id: 'j1',
        name: 'Test Mac',
        version: '0.1.0',
        online: false,
        lastSeenAt: '2026-01-01T10:00:00.000Z',
      },
    ])
  })

  it('asks the server to update to a version', async () => {
    const live = server('connected')
    await maruServerPeer(live, '0.3.0').update('0.3.0')
    expect(live.call).toHaveBeenCalledWith('server.update', { version: '0.3.0' })
  })
})
