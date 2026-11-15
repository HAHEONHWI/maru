import { useEffect, useState } from 'react'
import type { ApprovalsSnapshot } from '../../shared/approvals'

export function useApprovals(): ApprovalsSnapshot | null {
  const [snapshot, setSnapshot] = useState<ApprovalsSnapshot | null>(null)

  useEffect(() => {
    let mounted = true
    const off = window.maru.approvals.onChange(setSnapshot)
    void window.maru.approvals.snapshot().then((initial) => {
      if (mounted) setSnapshot((current) => current ?? initial)
    })
    return () => {
      mounted = false
      off()
    }
  }, [])

  return snapshot
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])

  return now
}
