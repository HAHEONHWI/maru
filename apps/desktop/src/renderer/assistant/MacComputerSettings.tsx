import { useEffect, useState } from 'react'
import type { MacComputerReady, MacComputerStatus } from '../../shared/mac-computer'
import { Group, Row } from './ui'

type State =
  | { kind: 'loading' }
  | { kind: 'offline' }
  | { kind: 'failed'; reason: string }
  | { kind: 'ready'; status: MacComputerReady }

export function MacComputerSettings() {
  const api = window.maru?.macComputer
  const [state, setState] = useState<State>(api ? { kind: 'loading' } : { kind: 'offline' })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (!api) return
    let live = true
    void api.status().then(
      (result) => {
        if (!live) return
        setState(viewOf(result))
      },
      () => {
        if (live) setState({ kind: 'failed', reason: 'Computer use status was not readable.' })
      },
    )
    return () => {
      live = false
    }
  }, [api])

  if (state.kind === 'loading') return <p>Checking computer use…</p>
  if (state.kind === 'offline') return <p>Connect to this Mac&apos;s Maru server.</p>
  if (state.kind === 'failed') return <p>{state.reason}</p>

  const status = state.status
  const version = status.agentDesktop.pinned
    ? (status.agentDesktop.version ?? 'installed')
    : status.install

  async function change(enabled: boolean) {
    const api = window.maru?.macComputer
    if (!api) return
    setBusy(true)
    setNote(null)
    const result = await api.setAside(enabled)
    setBusy(false)
    if (!result.ok) {
      setNote(result.error ?? 'The Aside setting was not saved.')
      return
    }
    setState({ kind: 'ready', status: { ...status, asideEnabled: result.asideEnabled } })
  }

  async function guide() {
    const api = window.maru?.macComputer
    if (!api) return
    setBusy(true)
    const result = await api.guide()
    setBusy(false)
    setNote(result.text)
  }

  return (
    <Group title="This Mac">
      <Row
        label="agent-desktop"
        description={status.agentDesktop.pinned ? 'Pinned release' : 'Install the pinned release'}
      >
        <span>{version}</span>
      </Row>
      <Row label="Accessibility" description={permissionLabel(status.permissions.accessibility)}>
        <span>{status.permissions.accessibility}</span>
      </Row>
      <Row
        label="Screen Recording"
        description={permissionLabel(status.permissions.screenRecording)}
      >
        <span>{status.permissions.screenRecording}</span>
      </Row>
      <Row label="Permission guide" description="Opens System Settings when a grant is missing.">
        <button type="button" onClick={() => void guide()} disabled={busy}>
          Open permission guide
        </button>
      </Row>
      <Row
        label="Aside"
        description={
          status.aside.installed
            ? 'Browser tasks only. Native apps stay on agent-desktop.'
            : 'Aside is not installed'
        }
      >
        <label>
          <input
            type="checkbox"
            aria-label="Use Aside for computer use (no history)"
            checked={status.asideEnabled}
            disabled={!status.aside.installed || busy}
            onChange={(event) => void change(event.target.checked)}
          />
          Use Aside for computer use (no history)
        </label>
      </Row>
      {note === null ? null : <p>{note}</p>}
    </Group>
  )
}

function viewOf(result: MacComputerStatus): State {
  if (!result.ok)
    return result.connected ? { kind: 'failed', reason: result.error } : { kind: 'offline' }
  return { kind: 'ready', status: result }
}

function permissionLabel(state: string): string {
  if (state === 'granted') return 'Allowed'
  if (state === 'denied') return 'Not allowed. Open the permission guide.'
  if (state === 'not_required') return 'Not required on this Mac.'
  return 'Unknown until agent-desktop answers.'
}
