import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useState, type ReactNode } from 'react'
import {
  parseRunsSettings,
  RUNS_DEFAULTS,
  type RunsSettings as Settings,
  type RunsSourceKind,
} from '../../shared/runs'
import { refreshRuns } from './useRuns'

const KINDS: { id: RunsSourceKind; label: string }[] = [
  { id: 'local', label: 'This computer' },
  { id: 'ssh', label: 'Over ssh' },
]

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
  description: string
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

/** Switching where runs live keeps a field the user changed and swaps the untouched defaults. */
function withKind(draft: Settings, kind: RunsSourceKind): Settings {
  const before = RUNS_DEFAULTS[draft.kind]
  const after = RUNS_DEFAULTS[kind]
  return {
    ...draft,
    kind,
    session: draft.session === before.session ? after.session : draft.session,
    root: draft.root === before.root ? after.root : draft.root,
  }
}

export function RunsSettings() {
  const [draft, setDraft] = useState<Settings | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'loading' })
  const ids = { host: useId(), session: useId(), root: useId() }

  useEffect(() => {
    let live = true
    void window.maru?.runs.settings().then((view) => {
      if (!live) return
      setDraft(view.settings)
      setStatus({ kind: 'editing', fromEnv: view.fromEnv })
    })
    return () => {
      live = false
    }
  }, [])

  if (!window.maru?.runs) return <p className="settings-value">Runs need the desktop app.</p>
  if (!draft) return <p className="settings-value">Loading…</p>

  const edit = (patch: Partial<Settings>) => {
    setDraft({ ...draft, ...patch })
    if (status.kind !== 'editing') setStatus({ kind: 'editing', fromEnv: [] })
  }

  async function save(settings: Settings) {
    const parsed = parseRunsSettings(settings)
    if (typeof parsed === 'string') return setStatus({ kind: 'invalid', reason: parsed })
    const result = await window.maru.runs.saveSettings(parsed)
    if (!result.ok) return setStatus({ kind: 'invalid', reason: result.reason })
    setDraft(result.view.settings)
    setStatus({ kind: 'saved' })
    refreshRuns()
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save(draft)
      }}
    >
      <section className="settings-group">
        <h4 className="settings-group-title">Background runs</h4>
        <div className="settings-card">
          <Row
            label="Where runs live"
            description="The machine whose tmux session and run folders Maru reads."
          >
            <RadioGroup.Root
              className="segmented"
              aria-label="Where runs live"
              orientation="horizontal"
              value={draft.kind}
              onValueChange={(kind) => {
                if (kind === 'local' || kind === 'ssh') edit(withKind(draft, kind))
              }}
            >
              {KINDS.map((kind) => (
                <RadioGroup.Item key={kind.id} value={kind.id} className="segment">
                  {kind.label}
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </Row>
          {draft.kind === 'ssh' && (
            <Row
              label="ssh host"
              description="A host or ~/.ssh/config alias that logs in with a key, without a prompt."
              htmlFor={ids.host}
            >
              <input
                id={ids.host}
                className="runs-settings-field"
                spellCheck={false}
                autoComplete="off"
                placeholder="home-server"
                value={draft.host}
                onChange={(event) => edit({ host: event.target.value })}
              />
            </Row>
          )}
          <Row
            label="tmux session"
            description="Each run is one window in this session."
            htmlFor={ids.session}
          >
            <input
              id={ids.session}
              className="runs-settings-field"
              spellCheck={false}
              autoComplete="off"
              value={draft.session}
              onChange={(event) => edit({ session: event.target.value })}
            />
          </Row>
          <Row
            label="Runs folder"
            description="One folder per run. ~/ is the home folder on that machine."
            htmlFor={ids.root}
          >
            <input
              id={ids.root}
              className="runs-settings-field"
              spellCheck={false}
              autoComplete="off"
              value={draft.root}
              onChange={(event) => edit({ root: event.target.value })}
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
            {status.kind === 'saved' && 'Saved. Open terminals reconnect from the Runs tab.'}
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
