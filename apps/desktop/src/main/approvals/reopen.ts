import type { Bridge, BridgeStatus } from '@chaeyn/maru-openclaw-bridge'
import { backoffDelay } from '../connection/backoff'

export type Link = {
  readonly bridge: Pick<Bridge, 'status' | 'onStatus'>
  close(): Promise<void>
}

export type ReopenDeps<T extends Link> = {
  open: () => T
  setTimeout: (callback: () => void, ms: number) => () => void
  random?: () => number
  onCloseError?: (error: unknown) => void
}

export type Reopening<T extends Link> = {
  /** The open link, or the last one while waiting to reopen, so its snapshot stays readable. */
  current(): T
  reopen(): void
  close(): Promise<void>
}

type Phase<T> =
  | { kind: 'open'; link: T; off: () => void }
  | { kind: 'waiting'; link: T; cancel: () => void }
  | { kind: 'closed'; link: T }

// The client stops retrying by itself on these, so a fresh link is the only way back.
const REOPEN_ON = new Set<BridgeStatus['kind']>(['pairing-required', 'paused'])

/** Keeps one Gateway link open, reopening it with backoff after pairing-required or a pause. */
export function keepReopening<T extends Link>(deps: ReopenDeps<T>): Reopening<T> {
  const random = deps.random ?? Math.random
  let attempt = 0
  let phase: Phase<T>

  const closeLink = (link: T) => {
    link.close().catch((error: unknown) => deps.onCloseError?.(error))
  }

  const leave = (current: Phase<T>) => {
    if (current.kind === 'open') {
      current.off()
      closeLink(current.link)
    } else if (current.kind === 'waiting') {
      current.cancel()
    }
  }

  const onStatus = (link: T, status: BridgeStatus) => {
    if (phase.kind !== 'open' || phase.link !== link) return
    if (status.kind === 'connected') attempt = 0
    if (!REOPEN_ON.has(status.kind)) return
    leave(phase)
    phase = {
      kind: 'waiting',
      link,
      cancel: deps.setTimeout(open, backoffDelay(attempt++, random)),
    }
  }

  function open() {
    const link = deps.open()
    phase = { kind: 'open', link, off: link.bridge.onStatus((status) => onStatus(link, status)) }
    onStatus(link, link.bridge.status)
  }

  open()

  return {
    current: () => phase.link,
    reopen() {
      if (phase.kind === 'closed') return
      leave(phase)
      attempt = 0
      open()
    },
    async close() {
      if (phase.kind === 'closed') return
      const last = phase
      phase = { kind: 'closed', link: last.link }
      if (last.kind === 'open') {
        last.off()
        await last.link.close()
      } else {
        last.cancel()
      }
    },
  }
}
