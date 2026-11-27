import { useEffect, useState } from 'react'
import type {
  MacBackend,
  MacComputerReady,
  MacComputerStatus,
  MacPermissionState,
} from '../../shared/mac-computer'
import { Group, Row } from './ui'
import { t, useT, type MessageKey } from '../i18n'

type State =
  | { kind: 'loading' }
  | { kind: 'offline' }
  | { kind: 'failed'; reason: string }
  | { kind: 'ready'; status: MacComputerReady }

export function MacComputerSettings() {
  const t = useT()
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
        if (live) setState({ kind: 'failed', reason: t('system.mac.unreadable') })
      },
    )
    return () => {
      live = false
    }
  }, [api, t])

  if (state.kind === 'loading') return <p>{t('system.mac.checking')}</p>
  if (state.kind === 'offline') return <p>{t('system.mac.connect')}</p>
  if (state.kind === 'failed') return <p>{state.reason}</p>

  const status = state.status
  const version = status.cuaDriver.installed
    ? (status.cuaDriver.version ?? t('system.mac.installed'))
    : t('system.mac.notInstalled')

  async function change(backend: MacBackend) {
    const api = window.maru?.macComputer
    if (!api) return
    setBusy(true)
    setNote(null)
    const result = await api.setBackend(backend)
    setBusy(false)
    if (!result.ok) {
      setNote(result.error ?? t('system.mac.notSaved'))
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
    <Group title={t('system.mac.title')}>
      <Row
        label="cua-driver"
        description={
          status.cuaDriver.pinned ? t('system.mac.pinned') : t('system.mac.installPinned')
        }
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
      <Row
        label={t('system.mac.accessibility')}
        description={permissionLabel(status.permissions.accessibility)}
      >
        <span>{t(STATE_WORD[status.permissions.accessibility])}</span>
      </Row>
      <Row
        label={t('system.mac.screenRecording')}
        description={permissionLabel(status.permissions.screenRecording)}
      >
        <span>{t(STATE_WORD[status.permissions.screenRecording])}</span>
      </Row>
      <Row label={t('system.mac.guide')} description={t('system.mac.guideDescription')}>
        <button type="button" onClick={() => void guide()} disabled={busy}>
          {t('system.mac.openGuide')}
        </button>
      </Row>
      <Row label="Aside" description={status.aside.reason ?? t('system.mac.asideDescription')}>
        <label className="settings-radio">
          <input
            type="radio"
            name="mac-backend"
            value="aside"
            checked={status.backend === 'aside'}
            disabled={!status.aside.installed || busy}
            onChange={() => void change('aside')}
          />
          {t('system.mac.useAside')}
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

const STATE_WORD: Record<MacPermissionState, MessageKey> = {
  granted: 'system.mac.state.granted',
  denied: 'system.mac.state.denied',
  not_required: 'system.mac.state.notRequired',
  unknown: 'system.mac.state.unknown',
}

function permissionLabel(state: MacPermissionState): string {
  if (state === 'granted') return t('system.mac.allowed')
  if (state === 'denied') return t('system.mac.notAllowed')
  if (state === 'not_required') return t('system.mac.notRequired')
  return t('system.mac.unknown')
}
