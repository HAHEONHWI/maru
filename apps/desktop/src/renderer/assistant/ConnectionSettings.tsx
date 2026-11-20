import { useState } from 'react'
import { maruServerUrlError, type ConnectionApi, type MaruServerApi } from '../../shared/connection'
import { maruServerSummary, useMaruServerView, type Summary } from './connection'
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

function MaruServer({ api }: { api: MaruServerApi }) {
  const view = useMaruServerView(api)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Summary | null>(null)
  if (!view) return <p className="settings-value">Loading…</p>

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
      <Group title="Maru Server">
        <Row label="Server address" description="Off. Pair a Maru Server to list its bots.">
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
    <Group title="Maru Server">
      <Row label="Server address" description="Every bot in the sidebar runs on this server.">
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

export function ConnectionSettings({ api }: { api: ConnectionApi | null }) {
  if (!api) {
    return (
      <Group title="Maru Server">
        <Row label="Connection" description="Pairing a Maru Server needs the desktop app.">
          <span className="settings-value">Browser preview</span>
        </Row>
      </Group>
    )
  }
  return <MaruServer api={api.maruServer} />
}
