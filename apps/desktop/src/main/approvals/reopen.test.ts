import type { BridgeStatus } from '@chaeyn/maru-openclaw-bridge'
import { describe, expect, it } from 'vitest'
import { keepReopening, type Link } from './reopen'

const PAIRING: BridgeStatus = {
  kind: 'pairing-required',
  pairing: { requestId: 'req-1', deviceId: null, requestedScopes: ['operator.approvals'] },
}
const CONNECTED: BridgeStatus = {
  kind: 'connected',
  scopes: [],
  methods: [],
  serverVersion: '2026.11.3',
}
const PAUSED: BridgeStatus = { kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'x' }

type FakeLink = Link & { closed: boolean; emit(status: BridgeStatus): void }

function fakeLink(initial: BridgeStatus = { kind: 'connecting' }): FakeLink {
  let status = initial
  const listeners = new Set<(status: BridgeStatus) => void>()
  const link: FakeLink = {
    closed: false,
    bridge: {
      get status() {
        return status
      },
      onStatus: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    close: () => {
      link.closed = true
      return Promise.resolve()
    },
    emit: (next) => {
      status = next
      for (const listener of listeners) listener(next)
    },
  }
  return link
}

function harness(initial?: BridgeStatus) {
  const links: FakeLink[] = []
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = []
  const reopening = keepReopening({
    open: () => {
      const link = fakeLink(links.length === 0 ? initial : undefined)
      links.push(link)
      return link
    },
    setTimeout: (run, ms) => {
      const timer = { ms, run, cancelled: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
    random: () => 0,
  })
  const last = () => {
    const link = links.at(-1)
    if (!link) throw new Error('no link opened')
    return link
  }
  return { reopening, links, timers, last }
}

describe('keepReopening', () => {
  it('reopens after pairing-required or a pause with growing backoff, reset by a connect', () => {
    const h = harness()

    h.last().emit(PAIRING)
    expect(h.links[0]?.closed).toBe(true)
    expect(h.reopening.current()).toBe(h.links[0])
    h.timers[0]?.run()
    h.last().emit(PAUSED)
    h.timers[1]?.run()
    h.last().emit(CONNECTED)
    h.last().emit(PAIRING)

    expect(h.links).toHaveLength(3)
    expect(h.timers.map((timer) => timer.ms)).toEqual([1_000, 2_000, 1_000])
    expect(h.reopening.current()).toBe(h.links[2])
  })

  it('leaves a healthy link alone', () => {
    const h = harness()
    h.last().emit(CONNECTED)
    h.last().emit({ kind: 'reconnecting', code: 1006, reason: 'socket closed', failure: null })

    expect(h.links).toHaveLength(1)
    expect(h.links[0]?.closed).toBe(false)
    expect(h.timers).toEqual([])
  })

  it('retries a link that opens already paused', () => {
    const h = harness({ kind: 'paused', detailCode: null, reason: 'bridge could not start' })
    expect(h.links[0]?.closed).toBe(true)
    expect(h.timers.map((timer) => timer.ms)).toEqual([1_000])
  })

  it('reopens at once on a settings change and drops the pending retry', () => {
    const h = harness()
    h.last().emit(PAIRING)

    h.reopening.reopen()
    h.last().emit(PAIRING)

    expect(h.timers[0]?.cancelled).toBe(true)
    expect(h.links).toHaveLength(2)
    expect(h.timers.map((timer) => timer.ms)).toEqual([1_000, 1_000])
  })

  it('closes the open link on a settings change before replacing it', () => {
    const h = harness()
    h.reopening.reopen()
    expect(h.links[0]?.closed).toBe(true)
    expect(h.links[1]?.closed).toBe(false)
  })

  it('stops retrying once closed', async () => {
    const h = harness()
    h.last().emit(PAIRING)
    await h.reopening.close()
    h.reopening.reopen()
    expect(h.timers[0]?.cancelled).toBe(true)
    expect(h.links).toHaveLength(1)

    const open = harness()
    await open.reopening.close()
    expect(open.links[0]?.closed).toBe(true)
  })
})
