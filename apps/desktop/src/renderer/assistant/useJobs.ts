import { useEffect, useState } from 'react'
import type { JobsSnapshot } from '../../shared/jobs'
import { useAssistant } from './context'

export function useJobs(agentId: string | null, sessionKey: string | null): JobsSnapshot | null {
  const { jobs } = useAssistant()
  const [snapshot, setSnapshot] = useState<JobsSnapshot | null>(null)
  const enabled = Boolean(jobs && agentId)

  useEffect(() => {
    if (!jobs || !agentId) return
    const input = {
      agentId,
      ...(sessionKey ? { sessionKey } : {}),
    }
    return jobs.watch(input, setSnapshot)
  }, [jobs, agentId, sessionKey])

  return enabled ? snapshot : null
}
