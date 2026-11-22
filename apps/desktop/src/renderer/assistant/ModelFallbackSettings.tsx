import { useEffect, useState } from 'react'
import { MAX_FALLBACKS, type ModelChain, type ModelChainsView } from '../../shared/model-chains'
import { modelName, type ControlsView } from '../../shared/session-settings'
import { ChoiceMenu } from './ChatControls'
import { useAssistant, useAssistantState } from './context'
import { Icon } from './icons'
import { Group, Row } from './ui'
import { modelListStatus, type Loaded } from './useChatControls'

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

function label(view: ControlsView | null, ref: string): string {
  return view ? modelName(view, ref) : ref
}

/** "Primary → first fallback → …", or what happens when there is no fallback. */
function chainSummary(chain: ModelChain, view: ControlsView | null = null): string {
  if (!chain.primary) {
    return chain.backend === 'maru-server'
      ? 'No model yet. Pick one so this bot can answer.'
      : 'The Gateway reports no model for this bot.'
  }
  const primary = label(view, chain.primary)
  if (chain.fallbacks.length === 0) {
    return `${primary} only. If it fails, this bot cannot answer.`
  }
  return [primary, ...chain.fallbacks.map((ref) => label(view, ref))].join(' → ')
}

function ChainEditor({
  chain,
  onSaved,
  onCancel,
}: {
  chain: ModelChain
  onSaved(): void
  onCancel(): void
}) {
  const { store } = useAssistant()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [attempt, setAttempt] = useState({ count: 0, refresh: false })
  const [primary, setPrimary] = useState(chain.primary)
  const [fallbacks, setFallbacks] = useState(chain.fallbacks)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const target = { agentId: chain.agentId, sessionKey: null }
    store.controls(attempt.refresh ? { ...target, refresh: true } : target).then(
      (view) => live && setLoaded({ status: 'ready', view, saving: false }),
      (failure: unknown) => live && setLoaded({ status: 'failed', error: errorText(failure) }),
    )
    return () => {
      live = false
    }
  }, [store, chain.agentId, attempt])

  const view = loaded.status === 'ready' ? loaded.view : null
  const status = modelListStatus(loaded, () => {
    setLoaded({ status: 'loading' })
    setAttempt((previous) => ({ count: previous.count + 1, refresh: true }))
  })
  const usable = (view?.models ?? []).filter((option) => !option.unavailable)
  const inChain = new Set([primary, ...fallbacks])
  const addable = usable.filter((option) => !inChain.has(option.ref))
  const move = (index: number, by: -1 | 1) => {
    const next = [...fallbacks]
    const [ref] = next.splice(index, 1)
    if (ref) next.splice(index + by, 0, ref)
    setFallbacks(next)
  }

  const save = async () => {
    if (!primary) return
    setSaving(true)
    setError(null)
    try {
      const result = await store.saveModelChain({ agentId: chain.agentId, primary, fallbacks })
      if (result.ok) onSaved()
      else setError(result.error)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setSaving(false)
    }
  }

  const unchanged =
    primary === chain.primary &&
    fallbacks.length === chain.fallbacks.length &&
    fallbacks.every((ref, index) => ref === chain.fallbacks[index])

  return (
    <div className="model-chain-editor">
      <Row label="Primary" description="The model this bot tries first.">
        <ChoiceMenu
          name={`Primary model for ${chain.name}`}
          text={primary ? label(view, primary) : 'Pick a model'}
          availability={view || status ? { ok: true } : { ok: false, reason: 'Loading models…' }}
          status={status}
          items={usable.map((option) => ({ id: option.ref, label: option.name }))}
          value={primary ?? ''}
          align="end"
          side="bottom"
          onSelect={(ref) => {
            setPrimary(ref)
            setFallbacks((current) => current.filter((candidate) => candidate !== ref))
          }}
        />
      </Row>
      <div className="model-chain-fallbacks">
        <span className="settings-row-label">Fallbacks</span>
        <span className="settings-row-description">
          Tried in order when the model before fails or is unavailable.
        </span>
        {fallbacks.length === 0 ? (
          <p className="settings-empty">No fallbacks.</p>
        ) : (
          <ol className="model-chain-list" aria-label={`Fallbacks for ${chain.name}`}>
            {fallbacks.map((ref, index) => (
              <li key={ref} className="model-chain-item">
                <span className="model-chain-position">{index + 1}</span>
                <span className="model-chain-name">{label(view, ref)}</span>
                <button
                  type="button"
                  className="icon-button"
                  data-size="sm"
                  aria-label={`Move ${label(view, ref)} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <Icon name="chevronUp" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  data-size="sm"
                  aria-label={`Move ${label(view, ref)} down`}
                  disabled={index === fallbacks.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <Icon name="chevronDown" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  data-size="sm"
                  aria-label={`Remove ${label(view, ref)}`}
                  onClick={() => setFallbacks(fallbacks.filter((candidate) => candidate !== ref))}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="inline-controls">
          <ChoiceMenu
            name={`Add a fallback for ${chain.name}`}
            icon="plus"
            text="Add fallback"
            availability={
              fallbacks.length >= MAX_FALLBACKS
                ? { ok: false, reason: `Use at most ${MAX_FALLBACKS} fallbacks.` }
                : addable.length === 0 && !status
                  ? { ok: false, reason: 'Every listed model is already in the chain.' }
                  : { ok: true }
            }
            status={status}
            items={addable.map((option) => ({ id: option.ref, label: option.name }))}
            value=""
            align="start"
            side="bottom"
            onSelect={(ref) => setFallbacks([...fallbacks, ref])}
          />
        </div>
      </div>
      {error && (
        <p className="status-line" data-tone="error" role="alert">
          <span className="status-line-dot" aria-hidden="true" />
          Couldn’t save: {error}
        </p>
      )}
      <div className="form-actions">
        <button type="button" className="text-button" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={saving || unchanged || !primary}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}

/** Settings → Account: each bot's model and the fallbacks the Gateway tries when it fails. */
export function ModelFallbackSettings() {
  const { store } = useAssistant()
  const connection = useAssistantState().index.server?.kind ?? 'off'
  const [view, setView] = useState<ModelChainsView | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    store.modelChains().then(
      (next) => live && setView(next),
      (failure: unknown) => live && setView({ ok: false, error: errorText(failure) }),
    )
    return () => {
      live = false
    }
  }, [store, connection, attempt])

  const reload = () => {
    setView(null)
    setAttempt((count) => count + 1)
  }

  let body
  if (!view) body = <p className="settings-empty">Loading bots from the Gateway…</p>
  else if (!view.ok) {
    body = (
      <div className="model-chain-card">
        <p className="status-line" data-tone="error">
          <span className="status-line-dot" aria-hidden="true" />
          {view.error}
        </p>
        <div className="inline-controls">
          <button type="button" className="text-button" onClick={reload}>
            Retry
          </button>
        </div>
      </div>
    )
  } else if (view.chains.length === 0) body = <p className="settings-empty">No bots yet.</p>
  else {
    body = (
      <>
        {view.readOnlyReason && (
          <p className="settings-card-note model-chain-note" role="status">
            {view.readOnlyReason}
          </p>
        )}
        {view.gatewayError && (
          <p className="settings-card-note model-chain-note" role="status">
            {view.gatewayError}
          </p>
        )}
        {view.chains.map((chain) =>
          editing === chain.agentId ? (
            <ChainEditor
              key={chain.agentId}
              chain={chain}
              onCancel={() => setEditing(null)}
              onSaved={() => {
                setEditing(null)
                reload()
              }}
            />
          ) : (
            <Row key={chain.agentId} label={chain.name} description={chainSummary(chain)}>
              <div className="settings-row-actions">
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Edit fallbacks for ${chain.name}`}
                  disabled={
                    (Boolean(view.readOnlyReason) && chain.backend !== 'maru-server') ||
                    editing !== null
                  }
                  onClick={() => setEditing(chain.agentId)}
                >
                  Edit
                </button>
              </div>
            </Row>
          ),
        )}
      </>
    )
  }

  return (
    <>
      <p className="settings-lede">
        {view?.ok && view.chains.some((chain) => chain.backend === 'maru-server')
          ? 'When a bot’s model fails or is unavailable, the next model in its chain answers. Maru saves a chain, in the Gateway config or on Maru Server, only when you press Save.'
          : 'When a bot’s model fails or is unavailable, the Gateway tries the next model in its chain. Maru changes the Gateway config only when you press Save.'}
      </p>
      <Group title="Model fallbacks">{body}</Group>
    </>
  )
}
