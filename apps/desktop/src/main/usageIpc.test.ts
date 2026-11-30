import type { IpcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { EventFrame, Result } from '@chaeyn/maru-protocol'
import { USAGE_CHANNEL, USAGE_EVENT_CHANNEL, type UsageListResult } from '../shared/usage'
import { MaruServerCallError } from './server/client'
import { registerUsageIpc } from './usageIpc'

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown

const LIST: Result<'usage.list'> = {
  checkedAt: '2026-03-10T09:00:00.000Z',
  agents: [
    {
      agent: 'claude',
      device: 'This device',
      plan: 'Team',
      limits: [{ name: 'All models', usedPercent: 55, resetsAt: null, window: 10080 }],
      unknown: null,
      checkedAt: '2026-03-10T09:00:00.000Z',
    },
  ],
}

function setup(
  call: UsageIpcDepsCall,
  onEvent?: (listener: (frame: EventFrame) => void) => () => void,
) {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  const sent: unknown[][] = []
  const webContents = { id: 1, send: (...args: unknown[]) => sent.push(args) }
  const stop = registerUsageIpc({
    ipc,
    getWindow: () => ({ isDestroyed: () => false, webContents }),
    call,
    ...(onEvent ? { onEvent } : {}),
  })
  async function invoke(sender: unknown = webContents, raw?: unknown): Promise<UsageListResult> {
    const fn = handlers.get(USAGE_CHANNEL)
    if (!fn) throw new Error('missing usage handler')
    return fn({ sender }, raw) as Promise<UsageListResult>
  }
  return { stop, invoke, webContents, sent }
}

type UsageIpcDepsCall = (refresh: boolean) => Promise<Result<'usage.list'>>

describe('usage ipc', () => {
  it('forwards each usage event to the window until stopped', () => {
    let listener: ((frame: EventFrame) => void) | null = null
    const unsubscribe = vi.fn()
    const t = setup(
      vi.fn(async () => LIST),
      (next) => {
        listener = next
        return unsubscribe
      },
    )
    const emit = (frame: EventFrame) => (listener as ((frame: EventFrame) => void) | null)?.(frame)
    emit({ event: 'usage', seq: 4, data: LIST })
    emit({ event: 'pin', seq: 5, data: { change: 'delete', id: 'pin-1' } } as unknown as EventFrame)
    expect(t.sent).toEqual([[USAGE_EVENT_CHANNEL, LIST]])
    t.stop()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('returns the list and asks for a fresh read only when refresh is true', async () => {
    const call = vi.fn(async () => LIST)
    const t = setup(call)
    try {
      await expect(t.invoke(t.webContents, true)).resolves.toEqual({ ok: true, list: LIST })
      await expect(t.invoke(t.webContents, false)).resolves.toEqual({ ok: true, list: LIST })
      await expect(t.invoke(t.webContents, { refresh: true })).resolves.toEqual({
        ok: true,
        list: LIST,
      })
      expect(call.mock.calls).toEqual([[true], [false], [false]])
    } finally {
      t.stop()
    }
  })

  it('hides a disconnected server and an unknown sender', async () => {
    const call = vi.fn(async () => {
      throw new MaruServerCallError('unavailable', 'Maru Server is not connected')
    })
    const t = setup(call)
    try {
      await expect(t.invoke()).resolves.toEqual({
        ok: false,
        reason: 'Maru Server is not connected',
      })
      await expect(t.invoke({ id: 99 }, true)).resolves.toEqual({
        ok: false,
        reason: 'Usage is not available',
      })
      expect(call).toHaveBeenCalledTimes(1)
    } finally {
      t.stop()
    }
  })

  it('hides a server that does not have the method', async () => {
    const call = vi.fn(async () => {
      throw new MaruServerCallError('unknown_method', 'unknown method')
    })
    const t = setup(call)
    try {
      await expect(t.invoke(t.webContents, true)).resolves.toEqual({
        ok: false,
        reason: 'unknown method',
      })
    } finally {
      t.stop()
    }
  })

  it('keeps a file path out of a failed read', async () => {
    const call = vi.fn(async () => {
      throw new Error('failed at /opt/secret/bin')
    })
    const t = setup(call)
    try {
      const result = await t.invoke()
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('failed at')
        expect(result.reason).not.toMatch(/[/\\]/)
        expect(result.reason.length).toBeLessThanOrEqual(200)
      }
    } finally {
      t.stop()
    }
  })
})
