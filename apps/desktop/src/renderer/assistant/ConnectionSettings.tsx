import { useState } from 'react'
import {
  gatewayUrlError,
  type ConnectionApi,
  type ConnectionDraft,
  type ConnectionView,
  type TokenChange,
} from '../../shared/connection'
import {
  SOURCE_LABEL,
  statusSummary,
  testSummary,
  useConnectionView,
  type Summary,
} from './connection'
import { Group, Row } from './ui'

function StatusLine({ summary, live }: { summary: Summary; live?: boolean }) {
  return (
    <p className="status-line" data-tone={summary.tone} role={live ? 'status' : undefined}>
      <span className="status-line-dot" aria-hidden="true" />
      {summary.text}
    </p>
  )
}

function tokenDescription(view: ConnectionView, change: TokenChange): string {
  if (change.kind === 'clear') return 'The token will be removed when you save.'
  if (change.kind === 'replace')
    return 'Paste the token from the Gateway host. It is never shown again.'
  if (!view.hasToken) return 'No token is set.'
  return `${SOURCE_LABEL[view.source]}. The token stays hidden.`
}

function Form({ api, view }: { api: ConnectionApi; view: ConnectionView }) {
  const [url, setUrl] = useState(view.url)
  const [token, setToken] = useState<TokenChange>({ kind: 'keep' })
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  const [result, setResult] = useState<Summary | null>(null)

  const urlError = gatewayUrlError(url.trim())
  const tokenIncomplete = token.kind === 'replace' && token.value.trim() === ''
  const draft: ConnectionDraft = { url, token }
  const disabled = busy !== null || urlError !== null || tokenIncomplete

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
        <Row label="Token" description={tokenDescription(view, token)}>
          {token.kind === 'replace' ? (
            <div className="inline-controls">
              <input
                className="text-input"
                type="password"
                aria-label="New Gateway token"
                autoComplete="off"
                spellCheck={false}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the user just asked to type a token
                autoFocus
                value={token.value}
                onChange={(event) => setToken({ kind: 'replace', value: event.target.value })}
              />
              <button
                type="button"
                className="text-button"
                onClick={() => setToken({ kind: 'keep' })}
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="inline-controls">
              <span className="settings-value">
                {token.kind === 'clear'
                  ? 'Will be cleared'
                  : view.hasToken
                    ? '••••••••'
                    : 'Not set'}
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => setToken({ kind: 'replace', value: '' })}
              >
                {view.hasToken ? 'Replace' : 'Set token'}
              </button>
              {view.hasToken && token.kind !== 'clear' && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setToken({ kind: 'clear' })}
                >
                  Clear
                </button>
              )}
              {token.kind === 'clear' && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setToken({ kind: 'keep' })}
                >
                  Undo
                </button>
              )}
            </div>
          )}
        </Row>
        {!view.canSaveToken && (
          <Row
            label="Secure storage"
            description="This system offers no keychain, so tokens can’t be saved."
          >
            <span className="settings-value">Unavailable</span>
          </Row>
        )}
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
      {result && <StatusLine summary={result} live />}
      <Group title="Status">
        <Row label="Live connection" description="What Maru sees right now.">
          <StatusLine summary={statusSummary(view.status)} />
        </Row>
      </Group>
    </>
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
