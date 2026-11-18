import { useEffect, useMemo, useState } from 'react'
import { rosterJobSubtitle } from './jobRoster'
import { useAssistant } from './context'
import { usePageVisible } from './pageVisible'

/** Polls job lists for roster subtitles (most important live job per bot). */
export function useJobSubtitles(agentIds: readonly string[]): ReadonlyMap<string, string> {
  const { workers } = useAssistant()
  const [map, setMap] = useState<ReadonlyMap<string, string>>(() => new Map())
  const key = useMemo(() => agentIds.join('\0'), [agentIds])
  const enabled = Boolean(workers && agentIds.length > 0)

  // Each tick reads every bot's Workers from the Gateway, so a hidden window does not tick.
  const visible = usePageVisible()

  useEffect(() => {
    if (!workers || agentIds.length === 0 || !visible) return
    let cancelled = false
    const tick = async () => {
      const entries = await Promise.all(
        agentIds.map(async (agentId) => {
          try {
            const snapshot = await workers.list({ agentId })
            const line = rosterJobSubtitle(snapshot.workers)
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
  }, [workers, key, agentIds, visible])

  return enabled ? map : EMPTY_MAP
}

const EMPTY_MAP: ReadonlyMap<string, string> = new Map()
