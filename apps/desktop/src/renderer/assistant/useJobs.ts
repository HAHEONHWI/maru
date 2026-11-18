import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { JobsSnapshot } from '../../shared/jobs'
import { useAssistant } from './context'
import { isRoutineWorker } from './jobEvents'

/** The bot whose Briefings view is open, if any. */
function useBriefingsAgent(): string | null {
  const { store } = useAssistant()
  return useSyncExternalStore(store.subscribe, () => {
    const view = store.getState().view
    return view?.kind === 'briefings' ? view.agentId : null
  })
}

/**
 * The Workers of one conversation, live. Main already keeps each snapshot to
 * the Workers its (bot, session) owns. A snapshot answers one such request, so
 * until the answer for the current one arrives this returns null, and a bot
 * switch never shows the previous bot's Workers. Briefings narrows to routines.
 */
export function useJobs(agentId: string | null, sessionKey: string | null): JobsSnapshot | null {
  const { jobs } = useAssistant()
  const routinesOnly = useBriefingsAgent() === agentId
  const [snapshot, setSnapshot] = useState<JobsSnapshot | null>(null)

  useEffect(() => {
    if (!jobs || !agentId) return
    const input = {
      agentId,
      ...(sessionKey ? { sessionKey } : {}),
    }
    let current = true
    const stop = jobs.watch(input, (next) => {
      if (current) setSnapshot(next)
    })
    return () => {
      current = false
      stop()
    }
  }, [jobs, agentId, sessionKey])

  return useMemo(() => {
    if (!jobs || !agentId || !snapshot) return null
    if (snapshot.agentId !== agentId || snapshot.sessionKey !== sessionKey) return null
    if (!routinesOnly) return snapshot
    const workers = snapshot.workers.filter(isRoutineWorker)
    return { ...snapshot, workers, jobs: workers }
  }, [jobs, agentId, sessionKey, routinesOnly, snapshot])
}
