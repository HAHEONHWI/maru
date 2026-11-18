import { useCallback, useEffect, useState } from 'react'
import {
  accountStatusLabel,
  accountStatusTone,
  type LoginOption,
  type ModelAccountProvider,
  type ModelAccountsApi,
  type ModelAccountsView,
  type WizardState,
  type WizardStepView,
} from '../../shared/model-accounts'
import { ChoiceMenu } from './ChatControls'
import { useAssistant, useAssistantState } from './context'
import { runOptimisticMutation } from './optimisticMutation'
import { Group, Row } from './ui'

type Tone = 'ok' | 'pending' | 'error' | 'idle'

function StatusLine({ tone, text }: { tone: Tone; text: string }) {
  return (
    <p className="status-line" data-tone={tone === 'idle' ? undefined : tone}>
      <span className="status-line-dot" aria-hidden="true" />
      {text}
    </p>
  )
}

function RetryButton({ onRetry }: { onRetry(): void }) {
  return (
    <div className="inline-controls">
      <button type="button" className="text-button" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}

function maskProfileId(profileId: string): string {
  const parts = profileId.split(':')
  if (parts.length < 2) return profileId
  const suffix = parts.slice(1).join(':')
  if (suffix.length <= 4) return `${parts[0]}:••••`
  return `${parts[0]}:••••${suffix.slice(-4)}`
}

function usedByLabel(agents: readonly string[]): string {
  if (agents.length === 0) return 'No agent uses this provider as its primary model yet.'
  if (agents.length === 1) return `Used by ${agents[0]}.`
  return `Used by ${agents.join(', ')}.`
}

function ProfileRow({
  provider,
  profile,
  canManage,
  busy,
  onProbe,
  onRemove,
}: {
  provider: ModelAccountProvider
  profile: ModelAccountProvider['profiles'][number]
  canManage: boolean
  busy: boolean
  onProbe(): void
  onRemove(): void
}) {
  return (
    <div className="settings-card model-account-card">
      <div className="model-account-card-head">
        <div>
          <div className="settings-row-label">{provider.displayName}</div>
          <div className="settings-row-description">
            {maskProfileId(profile.profileId)} · {profile.authType.replace('_', ' ')}
          </div>
        </div>
        <StatusLine
          tone={accountStatusTone(profile.status)}
          text={
            profile.expiryLabel
              ? `${accountStatusLabel(profile.status)} · ${profile.expiryLabel}`
              : accountStatusLabel(profile.status)
          }
        />
      </div>
      <p className="settings-row-description">{usedByLabel(profile.usedByAgents)}</p>
      {canManage && (
        <div className="inline-controls">
          <button type="button" className="text-button" disabled={busy} onClick={onProbe}>
            Test
          </button>
          <button type="button" className="text-button" disabled={busy} onClick={onRemove}>
            Remove
          </button>
        </div>
      )}
    </div>
  )
}

function WizardPanel({
  api,
  wizard,
  onChange,
  onDone,
}: {
  api: ModelAccountsApi
  wizard: WizardState & { kind: 'running' }
  onChange(next: WizardState): void
  onDone(): void
}) {
  const step = wizard.step
  const [draft, setDraft] = useState({
    stepId: step?.id ?? '',
    value: '',
    error: null as string | null,
  })
  const [busy, setBusy] = useState(false)
  const value = draft.stepId === (step?.id ?? '') ? draft.value : ''
  const error = draft.stepId === (step?.id ?? '') ? draft.error : null

  useEffect(() => {
    if (step?.externalUrl) void window.maru?.browser?.openExternal(step.externalUrl)
  }, [step?.externalUrl])

  const submit = async (stepId: string, answer?: string | boolean) => {
    setBusy(true)
    setDraft({ stepId, value: typeof answer === 'string' ? answer : '', error: null })
    try {
      const result = await api.loginNext({
        sessionId: wizard.sessionId,
        stepId,
        value: answer,
      })
      if (!result.ok) {
        setDraft({ stepId, value: typeof answer === 'string' ? answer : '', error: result.error })
        return
      }
      if (result.wizard.kind === 'done') {
        onDone()
        return
      }
      onChange(result.wizard)
    } catch (caught) {
      setDraft({
        stepId,
        value: typeof answer === 'string' ? answer : '',
        error: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    setBusy(true)
    try {
      await api.loginCancel(wizard.sessionId)
    } finally {
      setBusy(false)
      onDone()
    }
  }

  return (
    <Group title="Sign in">
      {step ? (
        <WizardStepBody
          step={step}
          value={value}
          onValue={(next) => setDraft({ stepId: step.id, value: next, error: null })}
        />
      ) : (
        <p className="settings-empty">Waiting for the Gateway…</p>
      )}
      {error && <StatusLine tone="error" text={error} />}
      <div className="inline-controls">
        {step?.type === 'note' || step?.type === 'progress' || step?.type === 'action' ? (
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={busy || !step}
            onClick={() => step && void submit(step.id)}
          >
            Continue
          </button>
        ) : null}
        {step?.type === 'confirm' ? (
          <>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={busy}
              onClick={() => void submit(step.id, true)}
            >
              Confirm
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void submit(step.id, false)}
            >
              Decline
            </button>
          </>
        ) : null}
        {step?.type === 'text' ? (
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={busy || value.trim() === ''}
            onClick={() => void submit(step.id, value)}
          >
            Continue
          </button>
        ) : null}
        {step?.type === 'select'
          ? step.options.map((option) => (
              <button
                key={option.value}
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void submit(step.id, option.value)}
              >
                {option.label}
              </button>
            ))
          : null}
        <button type="button" className="text-button" disabled={busy} onClick={() => void cancel()}>
          Cancel
        </button>
      </div>
    </Group>
  )
}

function WizardStepBody({
  step,
  value,
  onValue,
}: {
  step: WizardStepView
  value: string
  onValue(next: string): void
}) {
  return (
    <div className="settings-card">
      {step.title && <div className="settings-row-label">{step.title}</div>}
      {step.message && <p className="settings-row-description">{step.message}</p>}
      {step.externalUrl && (
        <p className="settings-row-description">
          Opened the provider sign-in page. Finish there, then continue here.
        </p>
      )}
      {step.deviceCode && (
        <Row
          label="Device code"
          description={step.deviceCodeMessage ?? 'Enter this code at the provider.'}
        >
          <span className="settings-value">{step.deviceCode}</span>
        </Row>
      )}
      {step.type === 'text' && (
        <input
          className="text-input"
          type={step.sensitive ? 'password' : 'text'}
          aria-label={step.title ?? 'Sign-in answer'}
          autoComplete="off"
          spellCheck={false}
          placeholder={step.placeholder ?? undefined}
          value={value}
          onChange={(event) => onValue(event.target.value)}
        />
      )}
    </div>
  )
}

function AddAccountForm({
  api,
  view,
  onSaved,
}: {
  api: ModelAccountsApi
  view: ModelAccountsView
  onSaved(): void
}) {
  const [provider, setProvider] = useState(view.catalog[0]?.id ?? 'anthropic')
  const [method, setMethod] = useState<'api-key' | string>('api-key')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: Tone; text: string } | null>(null)
  const [wizard, setWizard] = useState<(WizardState & { kind: 'running' }) | null>(null)

  const loginOptions: readonly LoginOption[] =
    view.providers.find((row) => row.provider === provider)?.loginOptions ?? []

  const saveKey = async (probe: boolean) => {
    setBusy(true)
    setMessage({ tone: 'pending', text: probe ? 'Testing…' : 'Saving…' })
    try {
      const result = await api.setApiKey({
        provider,
        apiKey,
        baseUrl: baseUrl.trim() === '' ? null : baseUrl.trim(),
        probe,
      })
      setApiKey('')
      if (!result.ok) {
        setMessage({ tone: 'error', text: result.error })
        return
      }
      const probeText =
        result.probe == null
          ? null
          : result.probe.status === 'ok'
            ? ` Probe ${result.probe.status}${result.probe.latencyMs != null ? ` (${result.probe.latencyMs} ms)` : ''}.`
            : ` Probe ${result.probe.status}${result.probe.error ? `: ${result.probe.error}` : '.'}`
      setMessage({
        tone: result.probe && result.probe.status !== 'ok' ? 'pending' : 'ok',
        text: `Saved ${result.profileId}.${result.warning ? ` ${result.warning}` : ''}${probeText ?? ''}`,
      })
      onSaved()
    } catch (caught) {
      setMessage({
        tone: 'error',
        text: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusy(false)
    }
  }

  const startLogin = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await api.loginStart({ authChoice: method })
      if (!result.ok) {
        setMessage({ tone: 'error', text: result.error })
        return
      }
      if (result.wizard.kind === 'done') {
        setMessage({ tone: 'ok', text: 'Signed in.' })
        onSaved()
        return
      }
      if (result.wizard.kind === 'error') {
        setMessage({ tone: 'error', text: result.wizard.error })
        return
      }
      setWizard(result.wizard)
    } catch (caught) {
      setMessage({
        tone: 'error',
        text: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusy(false)
    }
  }

  if (wizard) {
    return (
      <WizardPanel
        api={api}
        wizard={wizard}
        onChange={(next) => {
          if (next.kind === 'running') setWizard(next)
          else if (next.kind === 'done') {
            setWizard(null)
            setMessage({ tone: 'ok', text: 'Signed in.' })
            onSaved()
          } else {
            setWizard(null)
            setMessage({ tone: 'error', text: next.error })
          }
        }}
        onDone={() => {
          setWizard(null)
          onSaved()
        }}
      />
    )
  }

  return (
    <Group title="Add account">
      <Row label="Provider" description="Subscription or API provider on the Gateway.">
        <ChoiceMenu
          name="Provider"
          text={view.catalog.find((row) => row.id === provider)?.label ?? provider}
          availability={{ ok: true }}
          items={view.catalog.map((row) => ({ id: row.id, label: row.label }))}
          value={provider}
          align="end"
          side="bottom"
          onSelect={(id) => {
            setProvider(id)
            setMethod('api-key')
          }}
        />
      </Row>
      <Row
        label="Method"
        description="Paste an API key, or use a Gateway sign-in flow when offered."
      >
        <ChoiceMenu
          name="Sign-in method"
          text={loginOptions.find((option) => option.id === method)?.label ?? 'API key'}
          availability={{ ok: true }}
          items={[
            { id: 'api-key', label: 'API key' },
            ...loginOptions.map((option) => ({ id: option.id, label: option.label })),
          ]}
          value={method}
          align="end"
          side="bottom"
          onSelect={setMethod}
        />
      </Row>
      {method === 'api-key' ? (
        <>
          <Row
            label="API key"
            description="Sent once to the Gateway credential store. It is never shown again."
          >
            <input
              className="text-input"
              type="password"
              aria-label="API key"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </Row>
          <Row
            label="Base URL"
            description="Optional. For OpenAI-compatible endpoints, saved under models.providers on the Gateway."
          >
            <input
              className="text-input"
              aria-label="Base URL"
              spellCheck={false}
              autoComplete="off"
              placeholder="https://api.example.com/v1"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          </Row>
          <div className="inline-controls">
            <button
              type="button"
              className="text-button"
              disabled={busy || apiKey.trim() === ''}
              onClick={() => void saveKey(true)}
            >
              {busy ? 'Working…' : 'Test & save'}
            </button>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={busy || apiKey.trim() === ''}
              onClick={() => void saveKey(false)}
            >
              Save
            </button>
          </div>
        </>
      ) : (
        <div className="inline-controls">
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={busy}
            onClick={() => void startLogin()}
          >
            {busy ? 'Starting…' : 'Sign in'}
          </button>
        </div>
      )}
      {message && <StatusLine tone={message.tone} text={message.text} />}
    </Group>
  )
}

export function ModelAccountsSettings() {
  const { modelAccounts: api } = useAssistant()
  const [view, setView] = useState<ModelAccountsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionMessage, setActionMessage] = useState<{ tone: Tone; text: string } | null>(null)

  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // Reload when the connection changes, so a list read before connecting does not stay stale.
  const connection = useAssistantState().index.connection.kind

  const reload = useCallback(async () => {
    if (!api) return
    try {
      setView(await api.list())
      setLoadError(null)
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [api])

  useEffect(() => {
    if (!api) return
    let live = true
    api.list().then(
      (next) => {
        if (!live) return
        setView(next)
        setLoadError(null)
      },
      (caught: unknown) => {
        if (live) setLoadError(caught instanceof Error ? caught.message : String(caught))
      },
    )
    return () => {
      live = false
    }
  }, [api, connection, attempt])

  const retry = () => {
    setLoadError(null)
    setView(null)
    setAttempt((count) => count + 1)
  }

  if (!api) {
    return (
      <Group title="Model accounts">
        <p className="settings-empty">Model accounts need the desktop app bridge.</p>
      </Group>
    )
  }

  if (!view) {
    return (
      <Group title="Model accounts">
        {loadError ? (
          <>
            <StatusLine tone="error" text={`Couldn’t load model accounts. ${loadError}`} />
            <RetryButton onRetry={retry} />
          </>
        ) : (
          <p className="settings-empty">Loading accounts from the Gateway…</p>
        )}
      </Group>
    )
  }

  const canManage = view.access.canManage
  const profiles = view.providers.flatMap((provider) =>
    provider.profiles.map((profile) => ({ provider, profile })),
  )

  const run = async (label: string, action: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true)
    setActionMessage({ tone: 'pending', text: label })
    try {
      const result = await action()
      if (!result.ok) {
        setActionMessage({ tone: 'error', text: result.error ?? 'Request failed' })
        return
      }
      setActionMessage({ tone: 'ok', text: 'Done.' })
      await reload()
    } catch (caught) {
      setActionMessage({
        tone: 'error',
        text: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Group title="Model accounts">
        <p className="settings-lede">
          Provider credentials live on the Gateway. Maru lists status here and never keeps API keys
          after you save.
        </p>
        {(loadError ?? view.error) && (
          <>
            <StatusLine tone="error" text={loadError ?? view.error ?? ''} />
            {view.connected && <RetryButton onRetry={retry} />}
          </>
        )}
        {!view.access.canManage && <StatusLine tone="pending" text={view.access.reason} />}
        {profiles.length === 0 ? (
          <div className="settings-card">
            <p className="settings-empty">
              {view.connected
                ? 'No model accounts yet. Add an API key or sign in below.'
                : 'Connect to a Gateway to see model accounts.'}
            </p>
          </div>
        ) : (
          <div className="model-account-list">
            {profiles.map(({ provider, profile }) => (
              <ProfileRow
                key={`${provider.provider}:${profile.profileId}`}
                provider={provider}
                profile={profile}
                canManage={canManage}
                busy={busy}
                onProbe={() =>
                  void run('Testing…', async () => {
                    const result = await api.probe({
                      provider: provider.provider,
                      profileId: profile.profileId,
                    })
                    if (!result.ok) return result
                    setActionMessage({
                      tone: result.probe.status === 'ok' ? 'ok' : 'error',
                      text:
                        result.probe.status === 'ok'
                          ? `Connected${result.probe.latencyMs != null ? ` in ${result.probe.latencyMs} ms` : ''}.`
                          : (result.probe.error ?? `Probe ${result.probe.status}`),
                    })
                    return { ok: true }
                  })
                }
                onRemove={() => {
                  const previous = view
                  const next: ModelAccountsView = {
                    ...view,
                    providers: view.providers
                      .map((row) =>
                        row.provider === provider.provider
                          ? {
                              ...row,
                              profiles: row.profiles.filter(
                                (candidate) => candidate.profileId !== profile.profileId,
                              ),
                            }
                          : row,
                      )
                      .filter((row) => row.profiles.length > 0),
                  }
                  setView(next)
                  void runOptimisticMutation({
                    failureLabel: `Couldn't remove ${provider.displayName}`,
                    apply() {
                      return previous
                    },
                    rollback(snapshot) {
                      setView(snapshot)
                    },
                    commit: () =>
                      api.remove({
                        provider: provider.provider,
                        profileIds: [profile.profileId],
                      }),
                  }).then((ok) => {
                    if (ok) void reload()
                  })
                }}
              />
            ))}
          </div>
        )}
        {actionMessage && <StatusLine tone={actionMessage.tone} text={actionMessage.text} />}
      </Group>
      {canManage && view.connected && (
        <AddAccountForm api={api} view={view} onSaved={() => void reload()} />
      )}
    </>
  )
}
