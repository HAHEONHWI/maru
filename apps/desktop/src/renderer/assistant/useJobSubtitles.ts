import { useEffect, useMemo, useState } from 'react'
import { rosterJobSubtitle } from './jobRoster'
import { useAssistant } from './context'

/** Polls job lists for roster subtitles (most important live job per bot). */
export function useJobSubtitles(agentIds: readonly string[]): ReadonlyMap<string, string> {
  const { jobs } = useAssistant()
  const [map, setMap] = useState<ReadonlyMap<string, string>>(() => new Map())
  const key = useMemo(() => agentIds.join('\0'), [agentIds])
  const enabled = Boolean(jobs && agentIds.length > 0)

  useEffect(() => {
    if (!jobs || agentIds.length === 0) return
    let cancelled = false
    const tick = async () => {
      const entries = await Promise.all(
        agentIds.map(async (agentId) => {
          try {
            const snapshot = await jobs.list({ agentId })
            const line = rosterJobSubtitle(snapshot.jobs)
            return line ? ([agentId, line] as const) : null
          } catch {
            return null
          }
        }),
      )
      if (cancelled) return
      setMap(new Map(entries.flatMap((entry) => (entry ? [entry] : []))))
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [jobs, key, agentIds])

  return enabled ? map : EMPTY_MAP
}

const EMPTY_MAP: ReadonlyMap<string, string> = new Map()
