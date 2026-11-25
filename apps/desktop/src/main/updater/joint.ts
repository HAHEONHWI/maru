import { compareReleaseVersions } from '@chaeyn/maru-protocol'
import type { UpdateRestart } from '../../shared/updater'

/** The paired server as the updater sees it. */
export type ServerPeer = {
  /** The server's release version, or null when no server is paired or it does not answer. */
  version(): Promise<string | null>
  /** Asks the server to install `version` and restart. Rejects with the server's reason. */
  update(version: string): Promise<void>
}

/** Longer than the server's own wait before it puts the old build back. */
export const SERVER_RETURN_MS = 3 * 60 * 1000
export const SERVER_POLL_MS = 2000

export type JointClock = {
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

export const realClock: JointClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/**
 * Brings the paired server to `target` and waits until it answers on that version.
 * No server, or one already at `target` or newer, is a success with nothing to do.
 */
export async function updateServerTo(
  peer: ServerPeer,
  target: string,
  clock: JointClock = realClock,
): Promise<UpdateRestart> {
  const before = await peer.version().catch(() => null)
  if (before === null) return { ok: true }
  const order = compareReleaseVersions(before, target)
  if (order === null) return { ok: false, message: `Maru Server reported ${before}.` }
  if (order >= 0) return { ok: true }
  try {
    await peer.update(target)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, message: `Maru Server did not update. ${sentence(reason)}` }
  }
  const deadline = clock.now() + SERVER_RETURN_MS
  while (clock.now() < deadline) {
    await clock.sleep(SERVER_POLL_MS)
    const now = await peer.version().catch(() => null)
    if (now === target) return { ok: true }
  }
  return {
    ok: false,
    message: `Maru Server did not come back on ${target}, so it keeps ${before}.`,
  }
}

function sentence(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 'The server gave no reason.'
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}
