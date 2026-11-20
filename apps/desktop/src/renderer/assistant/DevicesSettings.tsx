import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { isSshHost } from '../../shared/runs'
import {
  DEVICE_KIND_LABEL,
  DEVICE_NAME_MAX,
  probeFixHint,
  type ServerDevice,
  type ServerDevicesApi,
  type ServerDeviceResult,
} from '../../shared/server-devices'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import { Group } from './ui'
import { serverDevicesApi, useServerDevices } from './useServerDevices'

type Notice = { tone: 'ok' | 'pending' | 'error'; text: string; hint?: string }

function StatusLine({ notice }: { notice: Notice }) {
  return (
    <div
      className="status-line"
      data-tone={notice.tone}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      <span className="status-line-dot" aria-hidden="true" />
      <span>
        {notice.text}
        {notice.hint && <span className="devices-hint">{notice.hint}</span>}
      </span>
    </div>
  )
}

function describe(device: ServerDevice): string {
  const kind = DEVICE_KIND_LABEL[device.kind]
  switch (device.kind) {
    case 'primary':
      return `${kind} · runs Maru Server, its bots, Workers, and terminals`
    case 'ssh':
      return `${kind} · ssh ${device.sshAlias ?? ''} from the server host`
    case 'joined':
      return `${kind} · runs Workers for the server`
    case 'client':
      return `${kind} · paired to use Maru`
  }
}

function failureText(result: Extract<ServerDeviceResult, { ok: false }>, action: string): Notice {
  return { tone: 'error', text: `Couldn’t ${action}: ${result.error}` }
}

function RevokeDialog({
  device,
  onCancel,
  onConfirm,
}: {
  device: ServerDevice | null
  onCancel(): void
  onConfirm(device: ServerDevice): void
}) {
  const container = usePortalContainer()
  return (
    <Dialog.Root open={device !== null} onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">
              <Icon name="alert" size={16} />
              Revoke {device?.name}?
            </Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              {device?.self
                ? 'This app is disconnected from Maru Server at once. Pair it again with a new code to reconnect.'
                : device?.kind === 'ssh'
                  ? 'Maru Server stops running Workers and terminals on this host. Add it again to use it.'
                  : 'The device is disconnected at once and cannot reconnect. Pair it again with a new code to use it.'}
            </Dialog.Description>
            <div className="confirm-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                onClick={() => device && onConfirm(device)}
              >
                Revoke
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function DeviceRow({
  device,
  disabled,
  onRename,
  onRevoke,
}: {
  device: ServerDevice
  disabled: boolean
  onRename(name: string): Promise<boolean>
  onRevoke(): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const editing = draft !== null
  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === null || draft.trim() === '') return
    setSaving(true)
    const ok = await onRename(draft.trim())
    setSaving(false)
    if (ok) setDraft(null)
  }
  if (draft !== null) {
    return (
      <form className="settings-row devices-row" onSubmit={(event) => void save(event)}>
        <div className="settings-row-text">
          <label className="settings-row-label" htmlFor={inputId}>
            Rename {device.name}
          </label>
          <span className="settings-row-description">{describe(device)}</span>
        </div>
        <div className="settings-row-control devices-rename">
          <input
            id={inputId}
            className="text-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={DEVICE_NAME_MAX}
            value={draft}
            ref={inputRef}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="inline-controls">
            <button type="button" className="text-button" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="text-button"
              data-variant="primary"
              disabled={disabled || saving || draft.trim() === ''}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    )
  }
  return (
    <div className="settings-row devices-row" data-kind={device.kind}>
      <div className="settings-row-text">
        <span className="settings-row-label">
          {device.name}
          {device.self && <span className="devices-badge">This device</span>}
        </span>
        <span className="settings-row-description">{describe(device)}</span>
      </div>
      <div className="settings-row-control">
        <div className="inline-controls">
          <button
            type="button"
            className="text-button"
            aria-label={`Rename ${device.name}`}
            disabled={disabled}
            onClick={() => setDraft(device.name)}
          >
            Rename
          </button>
          {device.kind !== 'primary' && (
            <button
              type="button"
              className="text-button"
              data-variant="danger"
              aria-label={`Revoke ${device.name}`}
              disabled={disabled}
              onClick={onRevoke}
            >
              Revoke
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function AddSshDevice({ api, disabled }: { api: ServerDevicesApi; disabled: boolean }) {
  const [host, setHost] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const ids = { host: useId(), name: useId() }
  const trimmed = host.trim()
  const valid = isSshHost(trimmed)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid) return
    setBusy(true)
    setNotice({ tone: 'pending', text: `Checking ${trimmed} from the server host…` })
    const result = await api.add({ host: trimmed, name: name.trim() })
    setBusy(false)
    if (result.ok) {
      setNotice({ tone: 'ok', text: `Added ${name.trim() || trimmed}.` })
      setHost('')
      setName('')
      return
    }
    setNotice({
      tone: 'error',
      text: `Couldn’t add ${trimmed}: ${result.error}`,
      ...(result.problem ? { hint: probeFixHint(result.problem, trimmed) } : {}),
    })
  }

  return (
    <section className="settings-group" aria-labelledby={`${ids.host}-title`}>
      <h4 className="settings-group-title" id={`${ids.host}-title`}>
        Add an ssh device
      </h4>
      <form className="settings-card" onSubmit={(event) => void submit(event)}>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={ids.host}>
              ssh host
            </label>
            <span className="settings-row-description">
              A host or ~/.ssh/config alias on the server host that logs in with a key. Maru Server
              checks it before adding it.
            </span>
          </div>
          <div className="settings-row-control">
            <input
              id={ids.host}
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="build-box"
              value={host}
              aria-invalid={trimmed !== '' && !valid}
              onChange={(event) => setHost(event.target.value)}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={ids.name}>
              Name
            </label>
            <span className="settings-row-description">Optional. The host is used when empty.</span>
          </div>
          <div className="settings-row-control">
            <input
              id={ids.name}
              className="text-input"
              autoComplete="off"
              maxLength={DEVICE_NAME_MAX}
              placeholder={trimmed || 'Build box'}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </div>
        <div className="inline-controls devices-actions">
          <button
            type="submit"
            className="text-button"
            data-variant="primary"
            disabled={disabled || busy || !valid}
          >
            {busy ? 'Checking…' : 'Add device'}
          </button>
        </div>
        {notice && <StatusLine notice={notice} />}
      </form>
    </section>
  )
}

export function DevicesSettings({ api = serverDevicesApi() }: { api?: ServerDevicesApi | null }) {
  const snapshot = useServerDevices(api)
  const [revoking, setRevoking] = useState<ServerDevice | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  if (!api || snapshot.state === 'off') return null

  const devices =
    snapshot.state === 'ready' || snapshot.state === 'offline' ? snapshot.devices : null
  const offline = snapshot.state !== 'ready'

  const rename = async (device: ServerDevice, name: string) => {
    const result = await api.rename({ id: device.id, name })
    setNotice(result.ok ? null : failureText(result, `rename ${device.name}`))
    return result.ok
  }

  const revoke = async (device: ServerDevice) => {
    setRevoking(null)
    const result = await api.revoke(device.id)
    setNotice(
      result.ok
        ? { tone: 'ok', text: `Revoked ${device.name}.` }
        : failureText(result, `revoke ${device.name}`),
    )
  }

  let body
  if (snapshot.state === 'loading')
    body = <p className="settings-empty">Loading devices from Maru Server…</p>
  else if (snapshot.state === 'failed') body = <p className="settings-empty">{snapshot.error}</p>
  else if (!devices) body = <p className="settings-empty">Maru Server is not connected.</p>
  else
    body = devices.map((device) => (
      <DeviceRow
        key={device.id}
        device={device}
        disabled={offline}
        onRename={(name) => rename(device, name)}
        onRevoke={() => setRevoking(device)}
      />
    ))

  return (
    <>
      <p className="settings-lede">
        Machines registered with Maru Server. Server bots can use the primary and every ssh device
        as a location.
      </p>
      <Group title="Devices">
        {body}
        {snapshot.state === 'offline' && devices && (
          <StatusLine
            notice={{
              tone: 'error',
              text: 'Maru Server is not connected. Reconnect to change devices.',
            }}
          />
        )}
        {notice && <StatusLine notice={notice} />}
      </Group>
      <AddSshDevice api={api} disabled={offline} />
      <RevokeDialog
        device={revoking}
        onCancel={() => setRevoking(null)}
        onConfirm={(device) => void revoke(device)}
      />
    </>
  )
}
