import { useCallback, useEffect, useState } from 'react'
import {
  parseWorkspacesSettings,
  type RemoteSettings,
  type WorkspaceCandidate,
} from '../../shared/runs'
import { refreshRuns } from './useRuns'

/** Per viewer and per device: a dismissed suggestion is a preference, not a setting. */
const DISMISSED_KEY = 'maru.workspaces.dismissedCandidates'

function readDismissed(): string[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeDismissed(hosts: readonly string[]) {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(hosts))
  } catch {
    // Private windows and blocked storage just show the card again next time.
  }
}

export { sshFixHint } from '../../shared/runs'

/** Appends one ssh location to the saved settings, as Settings → Workspaces would. */
export async function addSshLocation(remote: RemoteSettings): Promise<string | null> {
  const runs = window.maru?.runs
  if (!runs) return 'Workspaces need the desktop app.'
  const view = await runs.settings()
  const next = parseWorkspacesSettings({
    ...view.settings,
    remotes: [...view.settings.remotes, remote],
  })
  if (typeof next === 'string') return next
  const result = await runs.saveSettings(next)
  if (!result.ok) return result.reason
  refreshRuns()
  return null
}

export function useWorkspaceCandidates(): {
  candidates: readonly WorkspaceCandidate[]
  reload: () => void
  dismiss: (host: string) => void
} {
  const [all, setAll] = useState<readonly WorkspaceCandidate[]>([])
  const [dismissed, setDismissed] = useState<readonly string[]>(readDismissed)
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    const load = window.maru?.runs?.candidates
    if (!load) return
    load().then(
      (next) => live && setAll(next),
      () => live && setAll([]),
    )
    return () => {
      live = false
    }
  }, [round])
  const reload = useCallback(() => setRound((value) => value + 1), [])
  const dismiss = useCallback((host: string) => {
    setDismissed((current) => {
      const next = [...new Set([...current, host])]
      writeDismissed(next)
      return next
    })
  }, [])
  return {
    candidates: all.filter((candidate) => !dismissed.includes(candidate.suggested.host)),
    reload,
    dismiss,
  }
}
