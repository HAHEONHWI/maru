import { useCallback, useEffect, useId, useState } from 'react'
import {
  isSshHost,
  parseWorkspacesSettings,
  type HostTestResult,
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

type Step =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'adding' }
  | { kind: 'tested'; result: HostTestResult; host: string }
  | { kind: 'failed'; reason: string }

function TestLine({ step }: { step: Step }) {
  switch (step.kind) {
    case 'idle':
      return null
    case 'testing':
      return <>Connecting…</>
    case 'adding':
      return <>Adding…</>
    case 'failed':
      return <>{step.reason}</>
    case 'tested':
      if (step.result.ok) {
        return step.result.tmux ? (
          <>Connected. tmux is installed there.</>
        ) : (
          <>
            Connected, but tmux is not installed there, so Workers and kept terminals will not show.
          </>
        )
      }
      return (
        <>
          {step.result.reason} {sshFixHint(step.result.problem, step.host)}
        </>
      )
  }
}

/**
 * "Add <host> as an SSH workspace": the host is prefilled and editable (add
 * `user@` if the login name differs), Add tests the login first, and a failed
 * test explains the fix and still lets the user add it.
 */
function CandidateCard({
  candidate,
  add,
  onAdded,
  onDismiss,
}: {
  candidate: WorkspaceCandidate
  add: (remote: RemoteSettings) => Promise<string | null>
  onAdded: () => void
  onDismiss: () => void
}) {
  const [host, setHost] = useState(candidate.suggested.host)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const ids = { title: useId(), host: useId(), status: useId() }
  const trimmed = host.trim()
  const valid = isSshHost(trimmed)
  const busy = step.kind === 'testing' || step.kind === 'adding'
  const failedTest = step.kind === 'tested' && !step.result.ok && step.host === trimmed

  async function test(): Promise<HostTestResult | null> {
    const run = window.maru?.runs?.testHost
    if (!run) return null
    setStep({ kind: 'testing' })
    try {
      const result = await run(trimmed)
      setStep({ kind: 'tested', result, host: trimmed })
      return result
    } catch {
      setStep({ kind: 'failed', reason: 'Maru could not run the connection test.' })
      return null
    }
  }

  async function save() {
    setStep({ kind: 'adding' })
    const reason = await add({ ...candidate.suggested, host: trimmed }).catch(
      () => 'Could not save the location.',
    )
    if (reason) setStep({ kind: 'failed', reason })
    else onAdded()
  }

  async function testThenAdd() {
    const result = await test()
    if (result?.ok) await save()
  }

  return (
    <section className="settings-card workspace-candidate" aria-labelledby={ids.title}>
      <div className="workspace-candidate-text">
        <h5 className="workspace-candidate-title" id={ids.title}>
          Add {candidate.label} as an SSH workspace
        </h5>
        <p className="workspace-candidate-detail">
          {candidate.detail} Terminals, Worker terminals, and files there open in Maru over your own
          ssh config and agent. Runs folder {candidate.suggested.root}.
        </p>
      </div>
      <div className="workspace-candidate-controls">
        <label className="runs-visually-hidden" htmlFor={ids.host}>
          ssh host for {candidate.label}
        </label>
        <input
          id={ids.host}
          className="runs-settings-field"
          spellCheck={false}
          autoComplete="off"
          value={host}
          aria-describedby={ids.status}
          onChange={(event) => {
            setHost(event.target.value)
            setStep({ kind: 'idle' })
          }}
          onKeyDown={(event) => {
            // Inside Settings this sits in a form; Enter adds this host instead of saving the form.
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (valid && !busy) void (failedTest ? save() : testThenAdd())
          }}
        />
        <button
          type="button"
          className="runs-button runs-button-primary"
          disabled={!valid || busy}
          onClick={() => void (failedTest ? save() : testThenAdd())}
        >
          {failedTest ? 'Add anyway' : 'Add'}
        </button>
        <button
          type="button"
          className="runs-button"
          disabled={!valid || busy}
          onClick={() => void test()}
        >
          Test connection
        </button>
        <button type="button" className="runs-button" disabled={busy} onClick={onDismiss}>
          Not now
        </button>
      </div>
      <p
        className="runs-settings-result workspace-candidate-status"
        id={ids.status}
        role="status"
        data-ok={
          step.kind === 'failed' || failedTest
            ? 'false'
            : step.kind === 'tested' && step.result.ok
              ? 'true'
              : undefined
        }
      >
        {!valid && trimmed !== ''
          ? 'Enter an ssh host or alias, such as home-server or me@home-server.'
          : null}
        {valid ? <TestLine step={step} /> : null}
      </p>
    </section>
  )
}

/**
 * Recommended ssh locations (spec 0025). Settings passes its own `add` so the
 * form stays in step; elsewhere the location is appended to saved settings.
 */
export function WorkspaceRecommendations({
  add = addSshLocation,
  onAdded,
  title = 'Recommended',
}: {
  add?: (remote: RemoteSettings) => Promise<string | null>
  onAdded?: () => void
  title?: string | null
}) {
  const { candidates, reload, dismiss } = useWorkspaceCandidates()
  if (candidates.length === 0) return null
  return (
    <section className="settings-group workspace-candidates" aria-label="Recommended workspaces">
      {title ? <h4 className="settings-group-title">{title}</h4> : null}
      {candidates.map((candidate) => (
        <CandidateCard
          key={candidate.suggested.host}
          candidate={candidate}
          add={add}
          onAdded={() => {
            reload()
            onAdded?.()
          }}
          onDismiss={() => dismiss(candidate.suggested.host)}
        />
      ))}
    </section>
  )
}
