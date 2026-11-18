import { useState } from 'react'
import {
  gatewayUrlError,
  maruServerUrlError,
  type MaruServerApi,
  type ConnectionApi,
  type ConnectionDraft,
  type ConnectionView,
  type TokenChange,
} from '../../shared/connection'
import {
  maruServerSummary,
  shortDeviceCode,
  SOURCE_LABEL,
  statusSummary,
  testSummary,
  useConnectionView,
  useMaruServerView,
  type Summary,
} from './connection'
import { PairingHint } from './Pairing'
import { ProblemDetail } from './ProblemDetail'
import { Group, Row } from './ui'

function StatusLine({ summary }: { summary: Summary }) {
  return (
    <>
      <p className="status-line" data-tone={summary.tone}>
        <span className="status-line-dot" aria-hidden="true" />
        {summary.text}
      </p>
      <ProblemDetail summary={summary} />
    </>
  )
}

function tokenDescription(view: ConnectionView, change: TokenChange): string {
  if (change.kind === 'clear') return 'The token will be removed when you save.'
  if (change.kind === 'replace')
    return 'Paste the token from the Gateway host. It is never shown again.'
  if (!view.hasToken) return 'No token is set.'
  return `${SOURCE_LABEL[view.source]}. The token stays hidden.`
}

function secretDescription(opts: {
  hasValue: boolean
  change: TokenChange
  empty: string
  replacing: string
  clearing: string
  kept: string
}): string {
  if (opts.change.kind === 'clear') return opts.clearing
  if (opts.change.kind === 'replace') return opts.replacing
  if (!opts.hasValue) return opts.empty
  return opts.kept
}

function WriteOnlySecret({
  label,
  description,
  hasValue,
  change,
  onChange,
  inputLabel,
  setLabel,
}: {
  label: string
  description: string
  hasValue: boolean
  change: TokenChange
  onChange: (next: TokenChange) => void
  inputLabel: string
  setLabel: string
}) {
  return (
    <Row label={label} description={description}>
      {change.kind === 'replace' ? (
        <div className="inline-controls">
          <input
            className="text-input"
            type="password"
            aria-label={inputLabel}
            autoComplete="off"
            spellCheck={false}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the user just asked to type a secret
            autoFocus
            value={change.value}
            onChange={(event) => onChange({ kind: 'replace', value: event.target.value })}
          />
          <button type="button" className="text-button" onClick={() => onChange({ kind: 'keep' })}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="inline-controls">
          <span className="settings-value">
            {change.kind === 'clear' ? 'Will be cleared' : hasValue ? '••••••••' : 'Not set'}
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => onChange({ kind: 'replace', value: '' })}
          >
            {hasValue ? 'Replace' : setLabel}
          </button>
          {hasValue && change.kind !== 'clear' && (
            <button
              type="button"
              className="text-button"
              onClick={() => onChange({ kind: 'clear' })}
            >
              Clear
            </button>
          )}
          {change.kind === 'clear' && (
            <button
              type="button"
              className="text-button"
              onClick={() => onChange({ kind: 'keep' })}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </Row>
  )
}

function Form({ api, view }: { api: ConnectionApi; view: ConnectionView }) {
  const [url, setUrl] = useState(view.url)
  const [token, setToken] = useState<TokenChange>({ kind: 'keep' })
  const [cfAccessClientId, setCfAccessClientId] = useState<TokenChange>({ kind: 'keep' })
  const [cfAccessClientSecret, setCfAccessClientSecret] = useState<TokenChange>({ kind: 'keep' })
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  const [result, setResult] = useState<Summary | null>(null)

  const live = statusSummary(view.status)
  const urlError = gatewayUrlError(url.trim())
  const incomplete =
    (token.kind === 'replace' && token.value.trim() === '') ||
    (cfAccessClientId.kind === 'replace' && cfAccessClientId.value.trim() === '') ||
    (cfAccessClientSecret.kind === 'replace' && cfAccessClientSecret.value.trim() === '')
  const draft: ConnectionDraft = { url, token, cfAccessClientId, cfAccessClientSecret }
  const disabled = busy !== null || urlError !== null || incomplete

  const run = async (kind: 'test' | 'save', action: () => Promise<Summary>) => {
    setBusy(kind)
    try {
      setResult(await action())
    } catch (error) {
      setResult({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(null)
    }
  }

  const test = () =>
    run('test', async () => {
      setResult({ tone: 'pending', text: 'Testing…' })
      return testSummary(await api.test(draft))
    })

  const save = () =>
    run('save', async () => {
      const saved = await api.save(draft)
      if (!saved.ok) return { tone: 'error', text: saved.error }
      setUrl(saved.view.url)
      setToken({ kind: 'keep' })
      setCfAccessClientId({ kind: 'keep' })
      setCfAccessClientSecret({ kind: 'keep' })
      return { tone: 'ok', text: 'Saved. Reconnecting with the new settings.' }
    })

  return (
    <>
      <Group title="Gateway">
        <Row label="Gateway URL" description="The WebSocket address of your OpenClaw Gateway.">
          <input
            className="text-input"
            aria-label="Gateway URL"
            spellCheck={false}
            autoComplete="off"
            placeholder="ws://127.0.0.1:18789"
            value={url}
            aria-invalid={urlError !== null}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Row>
        <WriteOnlySecret
          label="Token"
          description={tokenDescription(view, token)}
          hasValue={view.hasToken}
          change={token}
          onChange={setToken}
          inputLabel="New Gateway token"
          setLabel="Set token"
        />
        {!view.canSaveToken && (
          <Row
            label="Secure storage"
            description="This system offers no keychain, so tokens can’t be saved."
          >
            <span className="settings-value">Unavailable</span>
          </Row>
        )}
      </Group>
      <Group title="Cloudflare Access (optional)">
        <WriteOnlySecret
          label="Client ID"
          description={secretDescription({
            hasValue: view.hasCfAccessClientId,
            change: cfAccessClientId,
            empty: 'Not set. Use for a Gateway behind Cloudflare Access.',
            replacing: 'Paste the Access service token Client ID. It stays in the main process.',
            clearing: 'The Client ID will be removed when you save.',
            kept: 'Saved. The value stays hidden.',
          })}
          hasValue={view.hasCfAccessClientId}
          change={cfAccessClientId}
          onChange={setCfAccessClientId}
          inputLabel="Cloudflare Access Client ID"
          setLabel="Set Client ID"
        />
        <WriteOnlySecret
          label="Client Secret"
          description={secretDescription({
            hasValue: view.hasCfAccessClientSecret,
            change: cfAccessClientSecret,
            empty: 'Not set.',
            replacing: 'Paste the Access service token Client Secret. It is never shown again.',
            clearing: 'The Client Secret will be removed when you save.',
            kept: 'Saved. The secret stays hidden.',
          })}
          hasValue={view.hasCfAccessClientSecret}
          change={cfAccessClientSecret}
          onChange={setCfAccessClientSecret}
          inputLabel="Cloudflare Access Client Secret"
          setLabel="Set Client Secret"
        />
      </Group>
      <div className="form-actions">
        <button
          type="button"
          className="text-button"
          disabled={disabled}
          onClick={() => void test()}
        >
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={disabled}
          onClick={() => void save()}
        >
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
      </div>
      {result && (
        <div role="status">
          <StatusLine summary={result} />
          {result.pairing && <PairingHint pairing={result.pairing} />}
        </div>
      )}
      <Group title="Status">
        <Row label="Live connection" description="What Maru sees right now.">
          <StatusLine summary={live} />
        </Row>
        {live.pairing && <PairingHint pairing={live.pairing} />}
        {view.status.kind === 'connected' && view.status.scopeUpgrade && (
          <Row
            label="Scope upgrade"
            description="Chat works with the scopes already approved for this device. Approve the pending request on the Gateway for routine and memory editing."
          >
            <span className="settings-value">
              {`operator.admin pending — request ${view.status.scopeUpgrade.requestId ?? 'unknown'}`}
            </span>
          </Row>
        )}
        <Row label="This device" description="Listed by openclaw devices list on the Gateway host.">
          <span className="device-code">{shortDeviceCode(view.deviceId)}</span>
        </Row>
        {view.deviceUnsavedReason !== null && (
          <Row
            label="Device identity"
            description={`Not saved, so the Gateway asks to approve Maru again after a restart. ${view.deviceUnsavedReason}.`}
          >
            <span className="settings-value">This run only</span>
          </Row>
        )}
      </Group>
      <MaruServer api={api.maruServer} />
      <Diagnostics api={api} />
    </>
  )
}

function MaruServer({ api }: { api: MaruServerApi }) {
  const view = useMaruServerView(api)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Summary | null>(null)
  if (!view) return null

  const urlError = maruServerUrlError(url.trim())
  const pair = async () => {
    setBusy(true)
    setResult({ tone: 'pending', text: 'Pairing…' })
    try {
      const paired = await api.pair({ url, code })
      if (paired.ok) {
        setCode('')
        setResult(null)
      } else {
        setResult({ tone: 'error', text: paired.error })
      }
    } finally {
      setBusy(false)
    }
  }

  if (view.url === null) {
    return (
      <Group title="Maru Server (preview)">
        <Row
          label="Server address"
          description="Off. Pair a Maru Server to list its bots next to your Gateway bots."
        >
          <input
            className="text-input"
            aria-label="Maru Server address"
            spellCheck={false}
            autoComplete="off"
            placeholder="wss://maru.example.com"
            value={url}
            aria-invalid={url.trim() !== '' && urlError !== null}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Row>
        <Row
          label="Pairing code"
          description="Run maru device pair on the server. The code works once, for ten minutes."
        >
          <div className="inline-controls">
            <input
              className="text-input"
              aria-label="Pairing code"
              spellCheck={false}
              autoComplete="off"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <button
              type="button"
              className="text-button"
              disabled={busy || urlError !== null || code.trim() === ''}
              onClick={() => void pair()}
            >
              {busy ? 'Pairing…' : 'Pair'}
            </button>
          </div>
        </Row>
        {result && (
          <div role="status">
            <StatusLine summary={result} />
          </div>
        )}
      </Group>
    )
  }

  return (
    <Group title="Maru Server (preview)">
      <Row label="Server address" description="Its bots are listed after your Gateway bots.">
        <div className="inline-controls">
          <span className="settings-value">{view.url}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setResult(null)
              void api.remove()
            }}
          >
            Remove
          </button>
        </div>
      </Row>
      <Row label="Live connection" description="What Maru sees right now.">
        <StatusLine summary={maruServerSummary(view.status)} />
      </Row>
    </Group>
  )
}

function Diagnostics({ api }: { api: ConnectionApi }) {
  const [copied, setCopied] = useState(false)
  return (
    <Group title="Diagnostics">
      <Row
        label="Connection report"
        description="Build, settings source, storage, device, status, and recent log lines. Secrets are left out."
      >
        <div className="form-actions">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              void api.copyDiagnostics().then(() => setCopied(true))
            }}
          >
            {copied ? 'Copied' : 'Copy diagnostics'}
          </button>
          <button type="button" className="text-button" onClick={() => void api.openLogs()}>
            Open logs folder
          </button>
        </div>
      </Row>
    </Group>
  )
}

export function ConnectionSettings({ api }: { api: ConnectionApi | null }) {
  const view = useConnectionView(api)
  if (!api) {
    return (
      <Group title="Gateway">
        <Row label="Connection" description="Gateway settings are available in the desktop app.">
          <span className="settings-value">Browser preview</span>
        </Row>
      </Group>
    )
  }
  if (!view) return <p className="settings-value">Loading…</p>
  return <Form api={api} view={view} />
}
