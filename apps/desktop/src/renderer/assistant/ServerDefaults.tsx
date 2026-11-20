import { useEffect, useState } from 'react'
import {
  SERVER_EFFORTS,
  type ServerDefaultsPatch,
  type ServerSettingsApi,
  type ServerSettingsSnapshot,
} from '../../shared/server-settings'
import {
  DEFAULT_CHOICE,
  isPermissionMode,
  PERMISSION_COPY,
  PERMISSION_MODES,
  thinkingLabel,
  type Availability,
} from '../../shared/session-settings'
import { ChoiceMenu, FullAccessDialog } from './ChatControls'
import { useAssistant } from './context'
import { Group, Row } from './ui'

function useServerSettings(api: ServerSettingsApi | null): ServerSettingsSnapshot {
  const [snapshot, setSnapshot] = useState<ServerSettingsSnapshot>({ state: 'off' })
  useEffect(() => {
    if (!api) return
    let live = true
    const off = api.onChange((next) => live && setSnapshot(next))
    void api.snapshot().then((next) => live && setSnapshot(next))
    return () => {
      live = false
      off()
    }
  }, [api])
  return snapshot
}

function availabilityOf(snapshot: ServerSettingsSnapshot, saving: boolean): Availability {
  switch (snapshot.state) {
    case 'loading':
    case 'off':
      return { ok: false, reason: 'Loading the defaults from Maru Server…' }
    case 'offline':
      return { ok: false, reason: 'Maru Server is not connected. Reconnect to change defaults.' }
    case 'failed':
      return { ok: false, reason: snapshot.error }
    case 'ready':
      return saving ? { ok: false, reason: 'Saving…' } : { ok: true }
  }
}

export function ServerDefaults() {
  const { serverSettings = null } = useAssistant()
  const snapshot = useServerSettings(serverSettings)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  if (!serverSettings || snapshot.state === 'off') return null

  const defaults =
    snapshot.state === 'ready' || snapshot.state === 'offline' ? snapshot.defaults : null
  const availability = availabilityOf(snapshot, saving)

  const save = async (patch: ServerDefaultsPatch) => {
    setSaving(true)
    setError(null)
    const result = await serverSettings.update(patch)
    setSaving(false)
    if (!result.ok) setError(result.error)
  }

  return (
    <Group title="Maru Server bots">
      <Row
        label="Permissions"
        description="What a server bot may do when it sets no mode. Saved on the server for every device."
      >
        <ChoiceMenu
          name="Server default permissions"
          icon="shield"
          text={defaults ? PERMISSION_COPY[defaults.permission].label : 'Loading…'}
          tone={defaults?.permission === 'full' ? 'warning' : undefined}
          availability={availability}
          items={PERMISSION_MODES.map((mode) => ({
            id: mode,
            label: PERMISSION_COPY[mode].label,
            detail: PERMISSION_COPY[mode].description,
          }))}
          value={defaults?.permission ?? ''}
          align="end"
          side="bottom"
          onSelect={(id) => {
            if (id === 'full') setConfirming(true)
            else if (isPermissionMode(id)) void save({ permission: id })
          }}
        />
        <FullAccessDialog
          open={confirming}
          subject="server bots"
          host="Maru Server"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            void save({ permission: 'full' })
          }}
        />
      </Row>
      <Row
        label="Reasoning effort"
        description="How long a server bot thinks when it sets no effort."
      >
        <ChoiceMenu
          name="Server default reasoning effort"
          text={
            defaults ? (defaults.effort ? thinkingLabel(defaults.effort) : 'Default') : 'Loading…'
          }
          availability={availability}
          items={[
            { id: DEFAULT_CHOICE, label: 'Default', detail: 'Each model’s own default' },
            ...SERVER_EFFORTS.map((effort) => ({ id: effort, label: thinkingLabel(effort) })),
          ]}
          value={defaults ? (defaults.effort ?? DEFAULT_CHOICE) : ''}
          align="end"
          side="bottom"
          onSelect={(id) => void save({ effort: id || null })}
        />
      </Row>
      {error && (
        <p className="status-line" data-tone="error" role="alert">
          <span className="status-line-dot" aria-hidden="true" />
          Couldn’t save: {error}
        </p>
      )}
    </Group>
  )
}
