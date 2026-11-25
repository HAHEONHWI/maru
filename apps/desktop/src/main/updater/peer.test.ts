import { describe, expect, it, vi } from 'vitest'
import type { MaruServerService } from '../server/service'
import { maruServerPeer } from './peer'

function server(kind: 'connected' | 'off') {
  const call = vi.fn(async (method: string) =>
    method === 'app.version'
      ? { version: '0.2.0', minDesktop: '0.1.0' }
      : { from: '0.2.0', to: '0.3.0' },
  )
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

  it('asks the server to update to a version', async () => {
    const live = server('connected')
    await maruServerPeer(live, '0.3.0').update('0.3.0')
    expect(live.call).toHaveBeenCalledWith('server.update', { version: '0.3.0' })
  })
})
