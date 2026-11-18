import { useCallback, useEffect, useState } from 'react'
import {
  parseWorkspacesSettings,
  type RemoteSettings,
  type SshProblem,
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

/** How to fix each ssh failure, in the user's own terminal. Maru never asks for secrets. */
export function sshFixHint(problem: SshProblem, host: string): string {
  switch (problem) {
    case 'no-key':
      return 'Load a key into your ssh agent (ssh-add) or set IdentityFile for this host in ~/.ssh/config. Maru never asks for or stores a password.'
    case 'host-key-unknown':
      return `Run ssh ${host} once in a terminal and accept its host key, then test again.`
    case 'host-key-changed':
      return 'Make sure the machine is the one you expect, then update ~/.ssh/known_hosts.'
    case 'unknown-host':
      return 'Use a name this computer can resolve, or a Host alias from ~/.ssh/config.'
    case 'unreachable':
    case 'timeout':
      return 'Check that the machine is on, sshd runs there, and this computer can reach it (VPN, firewall).'
    case 'no-ssh':
      return 'Install the OpenSSH client on this computer.'
    case 'other':
      return `Try ssh ${host} in a terminal to see what it needs.`
  }
}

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
