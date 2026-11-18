import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Switch from '@radix-ui/react-switch'
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Agent } from '../../shared/assistant'
import {
  isSshHost,
  LOCAL_LOCATION,
  parseBotId,
  parseLocationId,
  parseWorkspacesSettings,
  PLACE_DEFAULTS,
  REMOTES_MAX,
  sshLocation,
  type NodeStatus,
  type PlaceSettings,
  type RemoteSettings,
  type WorkspacesSettings as Settings,
} from '../../shared/runs'
import { ChoiceMenu } from '../assistant/ChatControls'
import { Hint } from '../assistant/ui'
import { refreshRuns } from './useRuns'
import { WorkspaceRecommendations } from './WorkspaceRecommendations'

const PAIRING_DOCS = 'https://docs.openclaw.ai/nodes/pairing-and-status'

/** Segments fit the settings column only for a few short names; more or longer ones use a menu. */
const SEGMENTS_MAX = 3
const SEGMENT_LABEL_MAX = 14

export function locationControlKind(labels: readonly string[]): 'segmented' | 'select' {
  return labels.length <= SEGMENTS_MAX && labels.every((label) => label.length <= SEGMENT_LABEL_MAX)
    ? 'segmented'
    : 'select'
}

type Status =
  | { kind: 'loading' }
  | { kind: 'editing'; fromEnv: readonly string[] }
  | { kind: 'saved' }
  | { kind: 'invalid'; reason: string }

function Row({
  label,
  description,
  htmlFor,
  children,
}: {
  label: string
  description: ReactNode
  htmlFor?: string
  children: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        {htmlFor ? (
          <label className="settings-row-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="settings-row-label">{label}</span>
        )}
        <span className="settings-row-description">{description}</span>
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}

function Field({
  id,
  value,
  placeholder,
  onChange,
}: {
  id: string
  value: string
  placeholder?: string
  onChange: (value: string) => void
}) {
  return (
    <input
      id={id}
      className="runs-settings-field"
      spellCheck={false}
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

function nodeLine(status: NodeStatus, machine: string): string {
  switch (status.kind) {
    case 'unavailable':
      return status.reason
    case 'not-paired':
      return 'Not paired'
    case 'paired':
      if (status.pendingApproval) return 'Paired · waiting for approval on the Gateway'
      return status.connected ? `Paired · agents can act on ${machine}` : 'Paired · offline'
  }
}

function NodeStatusRow({ label }: { label: string }) {
  const [status, setStatus] = useState<NodeStatus | null>(null)
  useEffect(() => {
    let live = true
    window.maru.runs.nodeStatus().then(
      (next) => live && setStatus(next),
      () => live && setStatus({ kind: 'unavailable', reason: 'Could not read the node status.' }),
    )
    return () => {
      live = false
    }
  }, [])
  const machine = label.charAt(0).toLowerCase() + label.slice(1)
  return (
    <Row
      label="OpenClaw node"
      description={
        <>
          Pair {machine} on the Gateway so agents can run commands here.{' '}
          <a className="runs-link" href={PAIRING_DOCS} target="_blank" rel="noreferrer">
            How pairing works
          </a>
        </>
      }
    >
      <span className="settings-value" role="status">
        {status ? nodeLine(status, machine) : 'Checking…'}
      </span>
    </Row>
  )
}

/** The default follows its host through a rename and falls back to this computer when the host goes. */
function withRemotes(draft: Settings, remotes: RemoteSettings[], edited?: number): Settings {
  const at = (list: readonly RemoteSettings[], index: number) =>
    sshLocation(list[index]?.host.trim() ?? '')
  let defaultLocation = draft.defaultLocation
  if (edited !== undefined && defaultLocation === at(draft.remotes, edited)) {
    defaultLocation = at(remotes, edited)
  }
  if (!remotes.some((_, index) => at(remotes, index) === defaultLocation)) {
    defaultLocation = LOCAL_LOCATION
  }
  return { ...draft, remotes, defaultLocation }
}

function RemoteHost({
  remote,
  onChange,
  onRemove,
}: {
  remote: RemoteSettings
  onChange: (patch: Partial<RemoteSettings>) => void
  onRemove: () => void
}) {
  const ids = { host: useId(), session: useId(), root: useId() }
  const name = remote.host.trim() || 'new host'
  return (
    <fieldset className="settings-card runs-host">
      <legend className="runs-visually-hidden">{name}</legend>
      <Row
        label="ssh host"
        description="A host or ~/.ssh/config alias that logs in with a key, without a prompt."
        htmlFor={ids.host}
      >
        <Field
          id={ids.host}
          value={remote.host}
          placeholder="home-server"
          onChange={(host) => onChange({ host })}
        />
      </Row>
      <Row
        label="tmux session"
        description="Runs and terminals are windows in this session."
        htmlFor={ids.session}
      >
        <Field
          id={ids.session}
          value={remote.session}
          onChange={(session) => onChange({ session })}
        />
      </Row>
      <Row
        label="Runs folder"
        description="One folder per run. ~/ is the home folder on that host."
        htmlFor={ids.root}
      >
        <Field id={ids.root} value={remote.root} onChange={(root) => onChange({ root })} />
      </Row>
      <div className="runs-host-actions">
        <button type="button" className="runs-button runs-button-danger" onClick={onRemove}>
          Remove {name}
        </button>
      </div>
    </fieldset>
  )
}

export function WorkspacesSettings() {
  const [draft, setDraft] = useState<Settings | null>(null)
  const [localLabel, setLocalLabel] = useState('This computer')
  const [bots, setBots] = useState<readonly Agent[]>([])
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const ids = {
    session: useId(),
    root: useId(),
  }

  useEffect(() => {
    let live = true
    void window.maru?.runs.settings().then((view) => {
      if (!live) return
      setDraft(view.settings)
      setLocalLabel(
        view.locations.find((location) => location.kind === 'local')?.label ?? 'This computer',
      )
      setStatus({ kind: 'editing', fromEnv: view.fromEnv })
    })
    void window.maru?.assistant?.snapshot().then(
      (snap) => {
        if (live) setBots(snap.index.agents)
      },
      () => {
        if (live) setBots([])
      },
    )
    return () => {
      live = false
    }
  }, [])

  if (!window.maru?.runs) return <p className="settings-value">Workspaces need the desktop app.</p>
  if (!draft) return <p className="settings-value">Loading…</p>

  const edit = (next: Settings) => {
    setDraft(next)
    if (status.kind !== 'editing') setStatus({ kind: 'editing', fromEnv: [] })
  }
  const editLocal = (patch: Partial<PlaceSettings>) =>
    edit({ ...draft, local: { ...draft.local, ...patch } })
  const editRemote = (index: number, patch: Partial<RemoteSettings>) =>
    edit(
      withRemotes(
        draft,
        draft.remotes.map((remote, i) => (i === index ? { ...remote, ...patch } : remote)),
        index,
      ),
    )
  const removeRemote = (index: number) =>
    edit(
      withRemotes(
        draft,
        draft.remotes.filter((_, i) => i !== index),
      ),
    )
  const addRemote = () =>
    edit({ ...draft, remotes: [...draft.remotes, { host: '', ...PLACE_DEFAULTS.ssh }] })

  const choices = [
    { id: LOCAL_LOCATION, label: localLabel },
    ...draft.remotes
      .map((remote) => remote.host.trim())
      .filter(isSshHost)
      .map((host) => ({ id: sshLocation(host), label: host })),
  ]

  const botValue = draft.defaultNotifyBotId ?? ''
  const botChoices = [
    { id: '', label: 'No default bot' },
    ...bots.map((bot) => ({ id: bot.id, label: bot.isDefault ? `${bot.name} (default)` : bot.name })),
    ...(draft.defaultNotifyBotId && !bots.some((bot) => bot.id === draft.defaultNotifyBotId)
      ? [{ id: draft.defaultNotifyBotId, label: draft.defaultNotifyBotId }]
      : []),
  ]

  async function save(settings: Settings) {
    const parsed = parseWorkspacesSettings(settings)
    if (typeof parsed === 'string') return setStatus({ kind: 'invalid', reason: parsed })
    const result = await window.maru.runs.saveSettings(parsed)
    if (!result.ok) return setStatus({ kind: 'invalid', reason: result.reason })
    setDraft(result.view.settings)
    setStatus({ kind: 'saved' })
    refreshRuns()
  }

  /** One-click add saves the form with the new host, so the list and the file agree. */
  async function addRecommended(remote: RemoteSettings): Promise<string | null> {
    if (!draft) return 'Settings are still loading.'
    const parsed = parseWorkspacesSettings({ ...draft, remotes: [...draft.remotes, remote] })
    if (typeof parsed === 'string') return parsed
    const result = await window.maru.runs.saveSettings(parsed)
    if (!result.ok) return result.reason
    setDraft(result.view.settings)
    setStatus({ kind: 'saved' })
    refreshRuns()
    return null
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save(draft)
      }}
    >
      <WorkspaceRecommendations add={addRecommended} />
      <section className="settings-group">
        <h4 className="settings-group-title">{localLabel}</h4>
        <div className="settings-card">
          <Row
            label="tmux session"
            description="Runs and kept terminals are windows in this session."
            htmlFor={ids.session}
          >
            <Field
              id={ids.session}
              value={draft.local.session}
              onChange={(session) => editLocal({ session })}
            />
          </Row>
          <Row
            label="Runs folder"
            description="One folder per run. ~/ is your home folder."
            htmlFor={ids.root}
          >
            <Field
              id={ids.root}
              value={draft.local.root}
              onChange={(root) => editLocal({ root })}
            />
          </Row>
          <NodeStatusRow label={localLabel} />
        </div>
      </section>
      <section className="settings-group">
        <h4 className="settings-group-title">Remote hosts</h4>
        {draft.remotes.length === 0 && (
          <div className="settings-card">
            <p className="settings-empty">
              No remote hosts. Add one to open its terminals, runs, and Worker terminals over ssh.
            </p>
          </div>
        )}
        {draft.remotes.map((remote, index) => (
          <RemoteHost
            // Hosts are edited in place, so their position is the only stable identity.
            key={index}
            remote={remote}
            onChange={(patch) => editRemote(index, patch)}
            onRemove={() => removeRemote(index)}
          />
        ))}
        <div className="runs-settings-actions">
          <button
            type="button"
            className="runs-button"
            disabled={draft.remotes.length >= REMOTES_MAX}
            onClick={addRemote}
          >
            Add host
          </button>
        </div>
      </section>
      <section className="settings-group">
        <h4 className="settings-group-title">New terminals and runs</h4>
        <div className="settings-card">
          <Row label="Default location" description="Preselected in New terminal and New run.">
            {locationControlKind(choices.map((choice) => choice.label)) === 'segmented' ? (
              <RadioGroup.Root
                className="segmented"
                aria-label="Default location"
                orientation="horizontal"
                value={draft.defaultLocation}
                onValueChange={(raw) => {
                  const defaultLocation = parseLocationId(raw)
                  if (defaultLocation) edit({ ...draft, defaultLocation })
                }}
              >
                {choices.map((choice) => (
                  <Hint key={choice.id} label={choice.label}>
                    <RadioGroup.Item value={choice.id} className="segment">
                      {choice.label}
                    </RadioGroup.Item>
                  </Hint>
                ))}
              </RadioGroup.Root>
            ) : (
              <ChoiceMenu
                name="Default location"
                text={
                  choices.find((choice) => choice.id === draft.defaultLocation)?.label ?? localLabel
                }
                availability={{ ok: true }}
                items={choices}
                value={draft.defaultLocation}
                align="end"
                side="bottom"
                onSelect={(raw) => {
                  const defaultLocation = parseLocationId(raw)
                  if (defaultLocation) edit({ ...draft, defaultLocation })
                }}
              />
            )}
          </Row>
          <Row
            label="Notify bot when a run finishes"
            description="Sends one event to the owning bot’s Gateway session. On by default."
          >
            <Switch.Root
              className="switch"
              checked={draft.notifyRunComplete}
              onCheckedChange={(notifyRunComplete) => edit({ ...draft, notifyRunComplete })}
              aria-label="Notify bot when a run finishes"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </Row>
          <Row
            label="Default bot"
            description="Owns hand-started runs. The bot’s main session receives the completion event."
          >
            <ChoiceMenu
              name="Default bot"
              text={botChoices.find((choice) => choice.id === botValue)?.label ?? 'No default bot'}
              availability={
                draft.notifyRunComplete
                  ? { ok: true }
                  : { ok: false, reason: 'Turn on run notifications to pick a bot.' }
              }
              items={botChoices}
              value={botValue}
              align="end"
              side="bottom"
              onSelect={(raw) => edit({ ...draft, defaultNotifyBotId: parseBotId(raw) })}
            />
          </Row>
        </div>
        <div className="runs-settings-actions">
          <button type="submit" className="runs-button">
            Save
          </button>
          <p
            className="runs-settings-result"
            role="status"
            data-ok={status.kind === 'invalid' ? 'false' : undefined}
          >
            {status.kind === 'saved' && 'Saved. Open terminals reconnect from the Workers tab.'}
            {status.kind === 'invalid' && status.reason}
            {status.kind === 'editing' &&
              status.fromEnv.length > 0 &&
              `Defaults from ${status.fromEnv.join(', ')}. Saving here overrides them.`}
          </p>
        </div>
      </section>
    </form>
  )
}
