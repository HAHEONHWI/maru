import { useEffect, useRef, useState } from 'react'
import {
  AGENT_ENGINE_SPECS,
  formatElapsed,
  formatUsagePercent,
  isAgentStorageEngine,
  isSubscriptionEngine,
  needsBackupAccount,
  providerSubtitleOf,
  signInRowView,
  subscriptionEngineSpec,
  type HttpProvider,
  type SubscriptionAccountGroup,
  type SubscriptionActionInput,
  type SubscriptionActionResult,
  type SubscriptionDeviceState,
  type SubscriptionEngine,
  type SubscriptionRingTone,
  type SignInRowView,
  type SubscriptionsApi,
} from '../../shared/subscriptions'
import { writeClipboardText } from '../clipboard'
import { ChoiceMenu } from './ChatControls'
import { useAssistant } from './context'
import { formatUsageWindow } from './format'
import { ProviderRingAvatar } from './ProviderRingAvatar'
import { formatStamp } from './timeline'
import { Group, Row } from './ui'
import { useSubscriptions } from './useSubscriptions'

type AddKind = 'api-key' | 'chatgpt' | SubscriptionEngine

type Feedback = { tone: 'ok' | 'error'; text: string }

function addKindLabel(kind: AddKind): string {
  if (kind === 'api-key') return 'API key'
  if (kind === 'chatgpt') return 'ChatGPT subscription'
  return subscriptionEngineSpec(kind).addLabel
}

const ADD_KIND_ITEMS: { id: AddKind; label: string }[] = [
  { id: 'api-key', label: 'API key' },
  { id: 'claude', label: subscriptionEngineSpec('claude').addLabel },
  { id: 'chatgpt', label: 'ChatGPT subscription' },
  ...AGENT_ENGINE_SPECS.map((spec) => ({ id: spec.id, label: spec.addLabel })),
]

function isAddKind(value: string): value is AddKind {
  return value === 'api-key' || value === 'chatgpt' || isSubscriptionEngine(value)
}

function isSigningIn(
  signingIn: readonly SubscriptionActionInput[],
  serverId: string,
  accountId: string | null,
): boolean {
  return signingIn.some((entry) => entry.serverId === serverId && entry.accountId === accountId)
}

function FeedbackLine({ feedback }: { feedback: Feedback }) {
  return (
    <div className="subscription-feedback">
      <p className="status-line" data-tone={feedback.tone} role="status">
        <span className="status-line-dot" aria-hidden="true" />
        {feedback.text}
      </p>
    </div>
  )
}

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

const ACTION_LABEL: Record<Exclude<SubscriptionDeviceState['action'], null>, string> = {
  'sign-in': 'Sign in',
  'sign-out': 'Sign out',
  remove: 'Remove',
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (window.maru?.clipboard) {
      await writeClipboardText(text)
      return true
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    return false
  }
  return false
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

function planText(device: SubscriptionDeviceState, view: SignInRowView | null, now: number) {
  if (view) {
    const startedAt =
      device.signIn?.phase?.phase === 'on-device' ? null : (device.signIn?.startedAt ?? null)
    return startedAt === null ? view.text : `${view.text} ${formatElapsed(now - startedAt)}`
  }
  if (device.planShared === true) return 'Plan shared'
  return null
}

function retryText(device: SubscriptionDeviceState, now: number): string | null {
  if (device.signingIn || device.skipUntil === null) return null
  const at = Date.parse(device.skipUntil)
  return Number.isFinite(at) && at > now ? `Tries again ${formatStamp(at, now)}` : null
}

function SignInPanel({
  device,
  view,
  onSubmitCode,
  onCheck,
  onUseApiKey,
}: {
  device: SubscriptionDeviceState
  view: SignInRowView
  onSubmitCode(code: string): Promise<SubscriptionActionResult>
  onCheck(): Promise<SubscriptionActionResult>
  onUseApiKey?(): void
}) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<'url' | 'code' | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    },
    [],
  )

  if (!view.panel || (view.panel !== 'on-device' && !view.url)) return null
  const verificationUrl = view.url
  const spec = device.engine ? subscriptionEngineSpec(device.engine) : null
  const engineLabel = spec?.label ?? 'Claude'
  const reportsStatus = spec?.reportsStatus ?? true

  const copyField = async (kind: 'url' | 'code', value: string) => {
    const ok = await copyText(value)
    if (!ok) {
      setFeedback({ tone: 'error', text: 'Could not copy to the clipboard.' })
      return
    }
    if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    setCopied(kind)
    copyTimer.current = setTimeout(() => setCopied(null), 1500)
  }

  const run = async (action: () => Promise<SubscriptionActionResult>) => {
    setBusy(true)
    setFeedback(null)
    try {
      const result = await action()
      setFeedback(
        result.ok
          ? { tone: 'ok', text: result.message ?? 'Done.' }
          : { tone: 'error', text: result.error },
      )
      return result.ok
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="subscription-signin-panel" data-panel={view.panel}>
      {view.panel === 'device-code' && verificationUrl ? (
        <>
          <span className="subscription-device-hint">
            {view.code
              ? 'Open the sign-in page and enter this code. Maru finishes when the browser is done.'
              : 'Open this link and finish signing in. Maru finishes when the browser is done.'}
          </span>
          <div className="subscription-device-field">
            <span className="subscription-device-field-label">Verification URL</span>
            <div className="subscription-device-field-value">
              <code
                className="subscription-device-url"
                aria-label={`Verification URL for ${device.deviceName}`}
              >
                {verificationUrl}
              </code>
              <button
                type="button"
                className="text-button"
                aria-label={`Copy verification URL for ${device.deviceName}`}
                onClick={() => void copyField('url', verificationUrl)}
              >
                {copied === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
          {view.code && (
            <div className="subscription-device-field">
              <span className="subscription-device-field-label">Code</span>
              <div className="subscription-device-field-value">
                <code
                  className="subscription-user-code"
                  aria-label={`Code for ${device.deviceName}`}
                >
                  {view.code}
                </code>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Copy code for ${device.deviceName}`}
                  onClick={() => void copyField('code', view.code ?? '')}
                >
                  {copied === 'code' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
        </>
      ) : view.panel === 'on-device' ? (
        <>
          <span className="subscription-device-hint">
            {view.message ?? `Sign in to ${engineLabel} on ${device.deviceName}.`}
          </span>
          {view.code && (
            <div className="subscription-device-field">
              <span className="subscription-device-field-label">Command</span>
              <div className="subscription-device-field-value">
                <code
                  className="subscription-device-url"
                  aria-label={`Sign-in command for ${device.deviceName}`}
                >
                  {view.code}
                </code>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Copy sign-in command for ${device.deviceName}`}
                  onClick={() => void copyField('code', view.code ?? '')}
                >
                  {copied === 'code' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <span className="subscription-device-hint">
          {spec?.codePaste?.hint ??
            `Sign in to ${engineLabel} in your browser, then paste the code it shows.`}
        </span>
      )}
      {view.panel === 'code' && (
        <form
          className="subscription-code-form"
          onSubmit={(event) => {
            event.preventDefault()
            const value = code.trim()
            if (!value) return
            void run(() => onSubmitCode(value)).then((ok) => ok && setCode(''))
          }}
        >
          <input
            className="text-input"
            aria-label={`Sign-in code for ${device.deviceName}`}
            placeholder={spec?.codePaste?.placeholder ?? 'Paste the code'}
            autoComplete="off"
            spellCheck={false}
            value={code}
            disabled={busy}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="text-button" disabled={busy || code.trim() === ''}>
            Submit code
          </button>
        </form>
      )}
      <div className="inline-controls">
        {verificationUrl && (
          <a className="link-button" href={verificationUrl} target="_blank" rel="noreferrer">
            {view.panel === 'device-code' ? 'Open browser' : 'Open sign-in page'}
          </a>
        )}
        {view.panel === 'code' && verificationUrl && (
          <button
            type="button"
            className="text-button"
            aria-label={`Copy sign-in URL for ${device.deviceName}`}
            onClick={() => void copyField('url', verificationUrl)}
          >
            {copied === 'url' ? 'Copied' : 'Copy'}
          </button>
        )}
        {view.panel === 'on-device' && device.canUseApiKey && onUseApiKey && (
          <button type="button" className="text-button" disabled={busy} onClick={onUseApiKey}>
            Use an API key
          </button>
        )}
        {reportsStatus && (
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => void run(onCheck)}
          >
            Check again
          </button>
        )}
      </div>
      {feedback && <FeedbackLine feedback={feedback} />}
    </div>
  )
}

function ApiKeyPanel({
  device,
  onSubmitKey,
  onClose,
}: {
  device: SubscriptionDeviceState
  onSubmitKey(apiKey: string): Promise<SubscriptionActionResult>
  onClose(): void
}) {
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const spec = device.engine ? subscriptionEngineSpec(device.engine) : null
  const hint =
    spec?.apiKey?.hint.replace('{device}', device.deviceName) ??
    `Paste an API key for ${device.deviceName}. Sent directly to the server and never stored by Maru.`
  const placeholder = spec?.apiKey?.placeholder ?? 'Paste API key'

  const submit = async (value: string) => {
    setBusy(true)
    setFeedback(null)
    try {
      const result = await onSubmitKey(value)
      if (result.ok) {
        onClose()
        return
      }
      setFeedback({ tone: 'error', text: result.error })
    } catch (caught) {
      setFeedback({
        tone: 'error',
        text: caught instanceof Error ? caught.message : String(caught),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="subscription-signin-panel" data-panel="api-key">
      <span className="subscription-device-hint">{hint}</span>
      <form
        className="subscription-code-form"
        onSubmit={(event) => {
          event.preventDefault()
          const value = apiKey.trim()
          setApiKey('')
          if (!value) return
          void submit(value)
        }}
      >
        <input
          ref={inputRef}
          className="text-input"
          type="password"
          aria-label={`API key for ${device.deviceName}`}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          disabled={busy}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <button type="submit" className="text-button" disabled={busy || apiKey.trim() === ''}>
          {busy ? 'Signing in…' : 'Submit key'}
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </form>
      {feedback && (
        <div className="subscription-feedback">
          <p className="status-line" data-tone={feedback.tone} role="status">
            <span className="status-line-dot" aria-hidden="true" />
            {feedback.text}
            {feedback.tone === 'error' && (
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => {
                  setFeedback(null)
                  inputRef.current?.focus()
                }}
              >
                Retry
              </button>
            )}
          </p>
        </div>
      )}
    </div>
  )
}

function DeviceRow({
  device,
  busy,
  onSignIn,
  onSignOut,
  onTest,
  onCancel,
  onSubmitCode,
  onSubmitKey,
  onCheck,
}: {
  device: SubscriptionDeviceState
  busy: boolean
  onSignIn(): void
  onSignOut(): void
  onTest(): void
  onCancel(): void
  onSubmitCode(code: string): Promise<SubscriptionActionResult>
  onSubmitKey(apiKey: string): Promise<SubscriptionActionResult>
  onCheck(): Promise<SubscriptionActionResult>
}) {
  const [keyOpen, setKeyOpen] = useState(false)
  const view = device.signingIn ? signInRowView(device.signIn?.phase ?? null) : null
  const now = useNow(
    device.signIn?.startedAt != null && device.signIn?.phase?.phase !== 'on-device',
  )
  const showError =
    !device.signingIn &&
    device.error !== null &&
    device.error.trim() !== '' &&
    device.error.trim().toLowerCase() !== device.statusLabel.toLowerCase()
  const plan = planText(device, view, now)
  const retry = retryText(device, now)
  const usageWindows = device.signingIn
    ? []
    : device.usageWindows.filter((window) => window.resetsAt === null || window.resetsAt > now)
  const showUsage = device.usageUrl !== null && device.planShared === true && !device.signingIn
  const showKeyPanel = keyOpen && !device.signingIn && device.canUseApiKey

  return (
    <div className="subscription-device-row" data-signing-in={device.signingIn || undefined}>
      <div className="subscription-device-info">
        <span className="subscription-device-name">{device.deviceName}</span>
        <span className="subscription-device-status" data-tone={device.tone}>
          <span className="subscription-device-dot" aria-hidden="true" />
          <span>{device.statusLabel}</span>
          {plan && <span className="subscription-device-error">· {plan}</span>}
          {showError && <span className="subscription-device-error">· {device.error}</span>}
          {retry && <span className="subscription-device-error">· {retry}</span>}
        </span>
        {usageWindows.length > 0 && (
          <ul className="subscription-usage-list" aria-label={`Usage on ${device.deviceName}`}>
            {usageWindows.map((window) => (
              <li key={window.id} className="subscription-usage-row">
                <span className="subscription-usage-label">{window.label}</span>
                <span>{formatUsageWindow(window.usedPercent, window.resetsAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
        {device.planShared === false && !device.signingIn && (
          <span className="subscription-device-hint">
            Sign in again and allow Maru to use your plan, or add an API key.
          </span>
        )}
      </div>
      <div className="inline-controls">
        {showUsage && device.usageUrl && (
          <a
            className="link-button"
            href={device.usageUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Usage on ChatGPT for ${device.deviceName}`}
          >
            Usage
          </a>
        )}
        {device.signingIn ? (
          <button type="button" className="text-button" onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <>
            {device.canTest && (
              <button type="button" className="text-button" disabled={busy} onClick={onTest}>
                Test
              </button>
            )}
            {device.canUseApiKey && !showKeyPanel && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => setKeyOpen(true)}
              >
                Use an API key
              </button>
            )}
            {device.action !== null && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => {
                  setKeyOpen(false)
                  if (device.action === 'sign-in') onSignIn()
                  else onSignOut()
                }}
              >
                {ACTION_LABEL[device.action]}
              </button>
            )}
          </>
        )}
      </div>
      {view?.panel && (
        <SignInPanel
          device={device}
          view={view}
          onSubmitCode={onSubmitCode}
          onCheck={onCheck}
          onUseApiKey={
            device.canUseApiKey
              ? () => {
                  onCancel()
                  setKeyOpen(true)
                }
              : undefined
          }
        />
      )}
      {showKeyPanel && (
        <ApiKeyPanel device={device} onSubmitKey={onSubmitKey} onClose={() => setKeyOpen(false)} />
      )}
      {!device.signingIn && device.notice && (
        <p
          className="status-line subscription-device-notice"
          data-tone={device.notice.tone}
          role="status"
        >
          <span className="status-line-dot" aria-hidden="true" />
          {device.notice.text}
          {device.notice.retry && (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={device.notice.retry === 'sign-in' ? onSignIn : onTest}
            >
              Retry
            </button>
          )}
        </p>
      )}
    </div>
  )
}

function AccountCard({ group, api }: { group: SubscriptionAccountGroup; api: SubscriptionsApi }) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const usage = formatUsagePercent(group.usage)

  const runAction = async (key: string, action: () => Promise<SubscriptionActionResult>) => {
    setBusyKey(key)
    setFeedback(null)
    try {
      const result = await action()
      if (!result.ok) {
        if (!result.onRow) setFeedback({ tone: 'error', text: result.error })
        return
      }
      if (result.message) setFeedback({ tone: 'ok', text: result.message })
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
    <div
      className="settings-card subscription-account-card"
      data-tone={group.tone}
      data-provider={group.provider}
    >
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
              {providerSubtitleOf(group.provider, group.providerLabel)}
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
          const rowKey = `${device.serverId}:${device.engine ?? 'account'}:${device.accountId}`
          const agentEngine = isAgentStorageEngine(device.engine) ? device.engine : undefined
          const input: SubscriptionActionInput = {
            serverId: device.serverId,
            accountId: device.accountId,
            ...(agentEngine ? { engine: agentEngine } : {}),
          }
          return (
            <div key={rowKey} role="listitem">
              <DeviceRow
                device={device}
                busy={busyKey !== null}
                onSignIn={() => void runAction(rowKey, () => api.signIn(input))}
                onSignOut={() => void runAction(rowKey, () => api.signOut(input))}
                onTest={() => void runAction(rowKey, () => api.test(input))}
                onCancel={() => void api.cancel(input)}
                onSubmitCode={(code) => api.submitCode({ ...input, code })}
                onSubmitKey={(apiKey) => api.submitKey({ ...input, apiKey })}
                onCheck={() => api.check(input)}
              />
            </div>
          )
        })}
      </div>
      {feedback && <FeedbackLine feedback={feedback} />}
    </div>
  )
}

function AddSubscriptionCard({
  api,
  servers,
  signingIn,
  initialKind,
  onDone,
}: {
  api: SubscriptionsApi
  servers: readonly { serverId: string; deviceName: string }[]
  signingIn: readonly SubscriptionActionInput[]
  initialKind: AddKind
  onDone(): void
}) {
  const [serverId, setServerId] = useState(servers[0]?.serverId ?? '')
  const [kind, setKind] = useState<AddKind>(initialKind)
  const [provider, setProvider] = useState<HttpProvider>('anthropic')
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const targetServer = servers.find((server) => server.serverId === serverId) ?? servers[0]
  const resolvedServerId = targetServer?.serverId ?? ''
  const waiting = isSigningIn(signingIn, resolvedServerId, pendingId)

  const submit = async () => {
    if (!resolvedServerId) return
    setBusy(true)
    setFeedback(null)
    try {
      if (kind === 'chatgpt') {
        const id = slugAccountId('chatgpt', label || 'chatgpt')
        setPendingId(id)
        const result = await api.add({
          serverId: resolvedServerId,
          kind: 'chatgpt',
          id,
          label: label.trim() || 'ChatGPT',
        })
        setPendingId(null)
        if (!result.ok) {
          setFeedback({ tone: 'error', text: result.error })
          return
        }
        setLabel('')
        onDone()
        return
      }
      if (isSubscriptionEngine(kind)) {
        const spec = subscriptionEngineSpec(kind)
        const result = await api.add({
          serverId: resolvedServerId,
          kind: 'subscription',
          id: slugAccountId(spec.id, label || spec.id),
          label: label.trim() || spec.label,
          engine: spec.id,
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
          text={addKindLabel(kind)}
          availability={
            busy ? { ok: false, reason: 'Finish or cancel the sign-in first.' } : { ok: true }
          }
          items={ADD_KIND_ITEMS}
          value={kind}
          align="end"
          side="bottom"
          onSelect={(next) => {
            if (isAddKind(next)) setKind(next)
          }}
        />
      </Row>
      <Row
        label="Label"
        description={
          kind === 'chatgpt'
            ? 'Shown in the sidebar rail and Settings. Use the ChatGPT account email to group it across devices.'
            : 'Shown in the sidebar rail and Settings. Use an account email to group across devices.'
        }
      >
        <input
          className="text-input"
          aria-label="Subscription label"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          placeholder={
            isSubscriptionEngine(kind)
              ? subscriptionEngineSpec(kind).addPlaceholder
              : kind === 'chatgpt'
                ? 'ChatGPT Plus'
                : 'Anthropic backup'
          }
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </Row>
      {kind === 'chatgpt' && (
        <p className="settings-row-description subscription-add-note">
          Sign in with ChatGPT opens your browser on this computer. When you allow Maru to use your
          plan, the sign-in moves to {targetServer?.deviceName ?? 'your Maru Server'} and nothing is
          kept on this computer.
        </p>
      )}
      {isSubscriptionEngine(kind) && (
        <p className="settings-row-description subscription-add-note">
          {subscriptionEngineSpec(kind).addNote.replace(
            '{device}',
            targetServer?.deviceName ?? 'your Maru Server',
          )}
        </p>
      )}
      {kind === 'api-key' && (
        <>
          <Row label="Provider" description="Model provider for this API key.">
            <ChoiceMenu
              name="API key provider"
              text={HTTP_PROVIDER_OPTIONS.find((item) => item.id === provider)?.label ?? provider}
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
        {waiting && pendingId ? (
          <>
            <p className="status-line" data-tone="pending" role="status">
              <span className="status-line-dot" aria-hidden="true" />
              Waiting for the browser…
            </p>
            <button
              type="button"
              className="text-button"
              onClick={() => void api.cancel({ serverId: resolvedServerId, accountId: pendingId })}
            >
              Cancel sign-in
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={busy || (kind === 'api-key' && apiKey.trim() === '')}
              onClick={() => void submit()}
            >
              {kind === 'chatgpt' ? 'Sign in with ChatGPT' : busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={onDone}>
              Cancel
            </button>
          </>
        )}
      </div>
      {feedback && <FeedbackLine feedback={feedback} />}
    </Group>
  )
}

export function SubscriptionsSettings({ onOpenConnection }: { onOpenConnection?(): void }) {
  const { subscriptions: api } = useAssistant()
  const { snapshot, loading } = useSubscriptions()
  const [adding, setAdding] = useState<AddKind | null>(null)

  if (!api) return null

  const connectedServers = snapshot.servers.filter((server) => server.connected)

  return (
    <section className="settings-group" aria-labelledby="subscriptions-settings-title">
      <div className="subscriptions-settings-header">
        <h4 className="settings-group-title" id="subscriptions-settings-title">
          Subscriptions
        </h4>
        {connectedServers.length > 0 && (
          <button
            type="button"
            className="text-button"
            onClick={() => setAdding((open) => (open ? null : 'api-key'))}
          >
            {adding ? 'Close' : 'Add subscription'}
          </button>
        )}
      </div>
      <p className="settings-lede">
        Connected subscriptions across your Maru Servers, grouped by account. Tokens and keys stay
        on the server.
      </p>
      {adding && connectedServers.length > 0 && (
        <AddSubscriptionCard
          key={adding}
          api={api}
          servers={connectedServers}
          signingIn={snapshot.signingIn}
          initialKind={adding}
          onDone={() => setAdding(null)}
        />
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
                onClick={() => setAdding('api-key')}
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
          {needsBackupAccount(snapshot.accounts) && (
            <div className="settings-card subscription-advice" role="note">
              <p className="settings-row-description">
                Add a second account behind each subscription, such as an API key, so a bot keeps
                answering when a plan reaches its limit or its sign-in ends. Then add it as a
                fallback in Model fallbacks.
              </p>
              {connectedServers.length > 0 && (
                <button type="button" className="text-button" onClick={() => setAdding('api-key')}>
                  Add an API key
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
