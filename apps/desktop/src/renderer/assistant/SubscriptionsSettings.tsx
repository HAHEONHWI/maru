import { useState } from 'react'
import {
  formatUsagePercent,
  type HttpProvider,
  type SubscriptionAccountGroup,
  type SubscriptionDeviceState,
  type SubscriptionRingTone,
  type SubscriptionsApi,
} from '../../shared/subscriptions'
import { ChoiceMenu } from './ChatControls'
import { useAssistant } from './context'
import { ProviderRingAvatar } from './ProviderRingAvatar'
import { Group, Row } from './ui'
import { useSubscriptions } from './useSubscriptions'

type AddKind = 'api-key' | 'claude' | 'chatgpt'

const HTTP_PROVIDER_OPTIONS: readonly { id: HttpProvider; label: string }[] = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'google', label: 'Google' },
  { id: 'xai', label: 'xAI' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'openai-compatible', label: 'OpenAI-compatible' },
]

function statusLineTone(tone: SubscriptionRingTone): 'ok' | 'pending' | 'muted' {
  if (tone === 'ok') return 'ok'
  if (tone === 'warn') return 'pending'
  return 'muted'
}

function slugAccountId(prefix: string, label: string): string {
  const cleaned = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-]+$/g, '')
    .slice(0, 48)
  return cleaned ? `${prefix}-${cleaned}` : `${prefix}-${Date.now().toString(36)}`
}

const ACTION_LABEL: Record<SubscriptionDeviceState['action'], string> = {
  'sign-in': 'Sign in',
  'sign-out': 'Sign out',
  remove: 'Remove',
}

function DeviceRow({
  device,
  busy,
  onSignIn,
  onSignOut,
  onTest,
}: {
  device: SubscriptionDeviceState
  busy: boolean
  onSignIn(): void
  onSignOut(): void
  onTest(): void
}) {
  const showError =
    device.error !== null &&
    device.error.trim() !== '' &&
    device.error.trim().toLowerCase() !== device.statusLabel.toLowerCase()

  return (
    <div className="subscription-device-row">
      <div className="subscription-device-info">
        <span className="subscription-device-name">{device.deviceName}</span>
        <span className="subscription-device-status" data-tone={device.tone}>
          <span className="subscription-device-dot" aria-hidden="true" />
          <span>{device.statusLabel}</span>
          {showError && <span className="subscription-device-error">· {device.error}</span>}
        </span>
      </div>
      <div className="inline-controls">
        {device.canTest && (
          <button type="button" className="text-button" disabled={busy} onClick={onTest}>
            Test
          </button>
        )}
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={device.action === 'sign-in' ? onSignIn : onSignOut}
        >
          {ACTION_LABEL[device.action]}
        </button>
      </div>
    </div>
  )
}

function AccountCard({ group, api }: { group: SubscriptionAccountGroup; api: SubscriptionsApi }) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const usage = formatUsagePercent(group.usage)

  const runAction = async (
    key: string,
    action: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>,
  ) => {
    setBusyKey(key)
    setFeedback(null)
    try {
      const result = await action()
      if (result.ok) {
        if (result.message) setFeedback({ tone: 'ok', text: result.message })
      } else {
        setFeedback({ tone: 'error', text: result.error })
      }
    } catch (caught) {
      setFeedback({
        tone: 'error',
        text: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="settings-card subscription-account-card" data-tone={group.tone}>
      <div className="subscription-account-head">
        <div className="subscription-account-id">
          <ProviderRingAvatar
            provider={group.provider}
            tone={group.tone}
            usage={group.usage}
            size="md"
          />
          <div className="subscription-account-meta">
            <div className="settings-row-label">{group.label}</div>
            <div className="settings-row-description">
              {group.providerLabel}
              {group.devices.length > 1 ? ` · ${String(group.devices.length)} devices` : ''}
            </div>
          </div>
        </div>
        <p className="status-line" data-tone={statusLineTone(group.tone)}>
          <span className="status-line-dot" aria-hidden="true" />
          {usage ? `${group.statusLabel} · ${usage}` : group.statusLabel}
        </p>
      </div>
      <div className="subscription-device-list" role="list" aria-label={`${group.label} devices`}>
        {group.devices.map((device) => {
          const rowKey = `${device.serverId}:${device.accountId}`
          return (
            <div key={rowKey} role="listitem">
              <DeviceRow
                device={device}
                busy={busyKey !== null}
                onSignIn={() =>
                  void runAction(rowKey, () =>
                    api.signIn({ serverId: device.serverId, accountId: device.accountId }),
                  )
                }
                onSignOut={() =>
                  void runAction(rowKey, () =>
                    api.signOut({ serverId: device.serverId, accountId: device.accountId }),
                  )
                }
                onTest={() =>
                  void runAction(rowKey, () =>
                    api.test({ serverId: device.serverId, accountId: device.accountId }),
                  )
                }
              />
            </div>
          )
        })}
      </div>
      {feedback && (
        <p className="status-line" data-tone={feedback.tone} role="status">
          <span className="status-line-dot" aria-hidden="true" />
          {feedback.text}
        </p>
      )}
    </div>
  )
}

function AddSubscriptionCard({
  api,
  servers,
  onDone,
}: {
  api: SubscriptionsApi
  servers: readonly { serverId: string; deviceName: string }[]
  onDone(): void
}) {
  const [serverId, setServerId] = useState(servers[0]?.serverId ?? '')
  const [kind, setKind] = useState<AddKind>('api-key')
  const [provider, setProvider] = useState<HttpProvider>('anthropic')
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const targetServer = servers.find((server) => server.serverId === serverId) ?? servers[0]
  const resolvedServerId = targetServer?.serverId ?? ''

  const submit = async () => {
    if (!resolvedServerId) return
    setBusy(true)
    setFeedback(null)
    try {
      if (kind === 'claude') {
        const result = await api.add({
          serverId: resolvedServerId,
          kind: 'subscription',
          id: slugAccountId('claude', label || 'claude'),
          label: label.trim() || 'Claude',
          engine: 'claude',
        })
        if (!result.ok) {
          setFeedback({ tone: 'error', text: result.error })
          return
        }
        setLabel('')
        onDone()
        return
      }
      if (kind === 'api-key') {
        const keyToSend = apiKey
        setApiKey('')
        const result = await api.add({
          serverId: resolvedServerId,
          kind: 'api-key',
          id: slugAccountId(provider, label || provider),
          label: label.trim() || provider,
          provider,
          apiKey: keyToSend,
          baseUrl: baseUrl.trim() === '' ? null : baseUrl.trim(),
        })
        if (!result.ok) {
          setFeedback({ tone: 'error', text: result.error })
          return
        }
        setLabel('')
        setBaseUrl('')
        onDone()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Group title="Add subscription">
      {servers.length > 1 && (
        <Row label="Device" description="Which connected Maru Server will store this account.">
          <ChoiceMenu
            name="Device"
            text={targetServer?.deviceName ?? 'Select device'}
            availability={{ ok: true }}
            items={servers.map((server) => ({ id: server.serverId, label: server.deviceName }))}
            value={resolvedServerId}
            align="end"
            side="bottom"
            onSelect={setServerId}
          />
        </Row>
      )}
      <Row label="Kind" description="Choose a subscription or API key.">
        <ChoiceMenu
          name="Subscription kind"
          text={
            kind === 'api-key'
              ? 'API key'
              : kind === 'claude'
                ? 'Claude subscription'
                : 'ChatGPT subscription'
          }
          availability={{ ok: true }}
          items={[
            { id: 'api-key', label: 'API key' },
            { id: 'claude', label: 'Claude subscription' },
            { id: 'chatgpt', label: 'ChatGPT subscription' },
          ]}
          value={kind}
          align="end"
          side="bottom"
          onSelect={(next) => {
            if (next === 'api-key' || next === 'claude' || next === 'chatgpt') setKind(next)
          }}
        />
      </Row>
      {kind === 'chatgpt' ? (
        <div className="subscription-add-note">
          <p className="settings-row-description">
            ChatGPT sign-in uses OpenAI token sharing directly on your Maru Server so tokens never
            pass through the desktop UI. Run on {targetServer?.deviceName ?? 'your server'}:
          </p>
          <code className="subscription-command">
            maru account signin chatgpt --label &quot;you@example.com&quot;
          </code>
        </div>
      ) : (
        <>
          <Row
            label="Label"
            description="Shown in the sidebar rail and Settings. Use an account email to group across devices."
          >
            <input
              className="text-input"
              aria-label="Subscription label"
              autoComplete="off"
              spellCheck={false}
              placeholder={kind === 'claude' ? 'Claude Pro' : 'Anthropic backup'}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Row>
          {kind === 'api-key' && (
            <>
              <Row label="Provider" description="Model provider for this API key.">
                <ChoiceMenu
                  name="API key provider"
                  text={
                    HTTP_PROVIDER_OPTIONS.find((item) => item.id === provider)?.label ?? provider
                  }
                  availability={{ ok: true }}
                  items={HTTP_PROVIDER_OPTIONS.map((item) => ({ id: item.id, label: item.label }))}
                  value={provider}
                  align="end"
                  side="bottom"
                  onSelect={(next) => {
                    const matched = HTTP_PROVIDER_OPTIONS.find((item) => item.id === next)
                    if (matched) setProvider(matched.id)
                  }}
                />
              </Row>
              <Row
                label="API key"
                description="Sent directly to the server's sealed store. Never shown again."
              >
                <input
                  className="text-input"
                  type="password"
                  aria-label="Subscription API key"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
              </Row>
              {provider === 'openai-compatible' && (
                <Row label="Base URL" description="Endpoint URL for this OpenAI-compatible key.">
                  <input
                    className="text-input"
                    aria-label="Subscription base URL"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://api.example.com/v1"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                  />
                </Row>
              )}
            </>
          )}
          <div className="subscription-add-actions">
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={busy || (kind === 'api-key' && apiKey.trim() === '')}
              onClick={() => void submit()}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={onDone}>
              Cancel
            </button>
          </div>
        </>
      )}
      {feedback && (
        <p className="status-line" data-tone={feedback.tone} role="status">
          <span className="status-line-dot" aria-hidden="true" />
          {feedback.text}
        </p>
      )}
    </Group>
  )
}

export function SubscriptionsSettings({ onOpenConnection }: { onOpenConnection?(): void }) {
  const { subscriptions: api } = useAssistant()
  const { snapshot, loading } = useSubscriptions()
  const [adding, setAdding] = useState(false)

  if (!api) return null

  const connectedServers = snapshot.servers.filter((server) => server.connected)

  return (
    <section className="settings-group" aria-labelledby="subscriptions-settings-title">
      <div className="subscriptions-settings-header">
        <h4 className="settings-group-title" id="subscriptions-settings-title">
          Subscriptions
        </h4>
        {connectedServers.length > 0 && (
          <button type="button" className="text-button" onClick={() => setAdding((open) => !open)}>
            {adding ? 'Close' : 'Add subscription'}
          </button>
        )}
      </div>
      <p className="settings-lede">
        Connected subscriptions across your Maru Servers, grouped by account. Tokens and keys stay
        on the server.
      </p>
      {adding && connectedServers.length > 0 && (
        <AddSubscriptionCard api={api} servers={connectedServers} onDone={() => setAdding(false)} />
      )}
      {loading && snapshot.accounts.length === 0 ? (
        <div className="settings-card">
          <p className="settings-empty">Loading subscriptions…</p>
        </div>
      ) : snapshot.accounts.length === 0 ? (
        <div className="settings-card subscription-empty-card">
          <p className="settings-empty">
            {connectedServers.length > 0
              ? 'No connected subscriptions yet. Add an API key or sign in to a subscription.'
              : 'No connected subscriptions yet. Pair a Maru Server in Connection settings to view your subscriptions.'}
          </p>
          <div className="subscription-empty-actions">
            {connectedServers.length > 0 ? (
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                onClick={() => setAdding(true)}
              >
                Add subscription
              </button>
            ) : (
              onOpenConnection && (
                <button
                  type="button"
                  className="text-button"
                  data-variant="primary"
                  onClick={onOpenConnection}
                >
                  Open Connection settings
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <div className="subscription-account-list">
          {snapshot.accounts.map((group) => (
            <AccountCard key={group.key} group={group} api={api} />
          ))}
        </div>
      )}
    </section>
  )
}
