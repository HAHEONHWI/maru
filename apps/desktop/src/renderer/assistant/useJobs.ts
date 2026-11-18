import { useEffect, useMemo, useState } from 'react'
import type { WorkersSnapshot } from '../../shared/jobs'
import { useAssistant } from './context'
import { usePageVisible } from './pageVisible'

const MAX_CACHED = 50

/**
 * The last snapshot per (bot, session). A remount (a sibling pane closing, a
 * layout change) or a return to a chat renders this at once, so the Worker
 * list never blinks out while the new watch's first push is on its way.
 */
const lastSnapshots = new Map<string, WorkersSnapshot>()

function cacheKey(agentId: string, sessionKey: string | null): string {
  return `${agentId}\u0000${sessionKey ?? ''}`
}

function remember(snapshot: WorkersSnapshot): void {
  const key = cacheKey(snapshot.agentId, snapshot.sessionKey)
  lastSnapshots.delete(key)
  lastSnapshots.set(key, snapshot)
  while (lastSnapshots.size > MAX_CACHED) {
    const oldest = lastSnapshots.keys().next().value
    if (oldest === undefined) break
    lastSnapshots.delete(oldest)
  }
}

/** Test helper: forget cached snapshots. */
export function resetJobsCache(): void {
  lastSnapshots.clear()
}

/**
 * The Workers of one conversation, live. Main already keeps each snapshot to
 * the Workers its (bot, session) owns. A snapshot answers one such request, so
 * a bot switch never shows the previous bot's Workers. Until the current
 * watch's first push arrives this returns the last snapshot seen for the same
 * (bot, session), else null; the refresh replaces it in the background.
 */
export function useJobs(agentId: string | null, sessionKey: string | null): WorkersSnapshot | null {
  const { workers: api } = useAssistant()
  const [snapshot, setSnapshot] = useState<WorkersSnapshot | null>(() =>
    agentId ? (lastSnapshots.get(cacheKey(agentId, sessionKey)) ?? null) : null,
  )
  // A hidden window keeps its last list and stops asking the Gateway for a new one.
  const visible = usePageVisible()

  useEffect(() => {
    if (!api || !agentId || !visible) return
    const input = {
      agentId,
      ...(sessionKey ? { sessionKey } : {}),
    }
    let current = true
    const stop = api.watch(input, (next) => {
      remember(next)
      if (current) setSnapshot(next)
    })
    return () => {
      current = false
      stop()
    }
  }, [api, agentId, sessionKey, visible])

  return useMemo(() => {
    if (!api || !agentId) return null
    return snapshot?.agentId === agentId && snapshot.sessionKey === sessionKey
      ? snapshot
      : (lastSnapshots.get(cacheKey(agentId, sessionKey)) ?? null)
  }, [api, agentId, sessionKey, snapshot])
}
