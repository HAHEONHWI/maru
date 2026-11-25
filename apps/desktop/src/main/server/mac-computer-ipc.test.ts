import { describe, expect, it, vi } from 'vitest'
import { MAC_COMPUTER_CHANNELS } from '../../shared/mac-computer'
import { registerMacComputerIpc } from './mac-computer-ipc'
import type { MacComputerService } from './mac-computer'

describe('mac computer ipc', () => {
  it('rejects a backend that is not cua-driver or aside', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const ipc = {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
        handlers.set(channel, fn)
      },
      removeHandler: (channel: string) => {
        handlers.delete(channel)
      },
    }
    const setBackend = vi.fn()
    const service = { status: vi.fn(), guide: vi.fn(), setBackend } as unknown as MacComputerService
    registerMacComputerIpc({
      ipc: ipc as unknown as Parameters<typeof registerMacComputerIpc>[0]['ipc'],
      service,
    })
    const handler = handlers.get(MAC_COMPUTER_CHANNELS.backend)
    const result = await handler?.({}, 'agent-desktop')
    expect(result).toEqual({
      ok: false,
      backend: 'cua-driver',
      error: 'Choose cua-driver or aside.',
    })
    expect(setBackend).not.toHaveBeenCalled()
  })
})
