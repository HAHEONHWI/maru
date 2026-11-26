import { useEffect, useState } from 'react'
import type { MacBackend, MacComputerReady, MacComputerStatus } from '../../shared/mac-computer'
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
  // The install command lives in the reason note under the row, so the control column only says
  // what is on this Mac.
  const version = status.cuaDriver.installed
    ? (status.cuaDriver.version ?? 'installed')
    : 'not installed'

  async function change(backend: MacBackend) {
    const api = window.maru?.macComputer
    if (!api) return
    setBusy(true)
    setNote(null)
    const result = await api.setBackend(backend)
    setBusy(false)
    if (!result.ok) {
      setNote(result.error ?? 'The computer use setting was not saved.')
      return
    }
    setState({ kind: 'ready', status: { ...status, backend: result.backend } })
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
        label="cua-driver"
        description={status.cuaDriver.pinned ? 'Pinned release' : 'Install the pinned release'}
      >
        <label className="settings-radio">
          <input
            type="radio"
            name="mac-backend"
            value="cua-driver"
            checked={status.backend === 'cua-driver'}
            disabled={busy}
            onChange={() => void change('cua-driver')}
          />
          cua-driver
        </label>
        <span className="settings-value">{version}</span>
      </Row>
      {status.cuaDriver.reason === null ? null : (
        <p className="settings-card-note">{status.cuaDriver.reason}</p>
      )}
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
        description={status.aside.reason ?? 'No history. The same desktop tools go to Aside.'}
      >
        <label className="settings-radio">
          <input
            type="radio"
            name="mac-backend"
            value="aside"
            checked={status.backend === 'aside'}
            disabled={!status.aside.installed || busy}
            onChange={() => void change('aside')}
          />
          Use Aside for computer use (no history)
        </label>
      </Row>
      {note === null ? null : <p className="settings-card-note">{note}</p>}
    </Group>
  )
}

function viewOf(result: MacComputerStatus): State {
  if (!result.ok) {
    return result.connected ? { kind: 'failed', reason: result.error } : { kind: 'offline' }
  }
  return { kind: 'ready', status: result }
}

function permissionLabel(state: string): string {
  if (state === 'granted') return 'Allowed'
  if (state === 'denied') return 'Not allowed. Open the permission guide.'
  if (state === 'not_required') return 'Not required on this Mac.'
  return 'Unknown until cua-driver answers.'
}
