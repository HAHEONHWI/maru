import * as RadioGroup from '@radix-ui/react-radio-group'
import { useState } from 'react'
import {
  MARU_SERVER_PORT,
  maruServerReachError,
  maruServerReachLabel,
  maruServerUrlError,
  sameReach,
  serverPortError,
  sshHostError,
  type ConnectionApi,
  type MaruServerApi,
  type MaruServerReach,
} from '../../shared/connection'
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

type ReachKind = MaruServerReach['kind']

const REACH_KINDS: readonly { id: ReachKind; label: string }[] = [
  { id: 'address', label: 'At an address' },
  { id: 'ssh', label: 'Over ssh' },
]

type ReachDraft = { kind: ReachKind; url: string; host: string; port: string }

function draftOf(reach: MaruServerReach): ReachDraft {
  return reach.kind === 'address'
    ? { kind: 'address', url: reach.url, host: '', port: String(MARU_SERVER_PORT) }
    : { kind: 'ssh', url: '', host: reach.host, port: String(reach.port) }
}

function reachOf(draft: ReachDraft): MaruServerReach {
  return draft.kind === 'address'
    ? { kind: 'address', url: draft.url.trim() }
    : { kind: 'ssh', host: draft.host.trim(), port: Number(draft.port.trim()) }
}

/**
 * The server moved, or this app should reach it another way. The device stays paired, so only the
 * reach changes, and the app checks it with a hello before it saves.
 */
function ChangeReach({
  api,
  current,
  onDone,
}: {
  api: MaruServerApi
  current: MaruServerReach
  onDone: () => void
}) {
  const [draft, setDraft] = useState(() => draftOf(current))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reach = reachOf(draft)
  const reachError = maruServerReachError(reach)
  const edit = (change: Partial<ReachDraft>) => {
    setDraft({ ...draft, ...change })
    setError(null)
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const moved = await api.move(reach)
      if (moved.ok) onDone()
      else setError(moved.error)
    } finally {
      setBusy(false)
    }
  }
  const actions = (
    <>
      <button
        type="button"
        className="text-button"
        disabled={busy || reachError !== null || sameReach(reach, current)}
        onClick={() => void save()}
      >
        {busy ? 'Checking…' : 'Save'}
      </button>
      <button type="button" className="text-button" disabled={busy} onClick={onDone}>
        Cancel
      </button>
    </>
  )
  return (
    <>
      <Row
        label="Reach the server"
        description="This device stays paired. Maru checks the new way before it saves it."
      >
        <RadioGroup.Root
          className="segmented"
          aria-label="How this app reaches the server"
          orientation="horizontal"
          value={draft.kind}
          onValueChange={(value) => {
            if (value === 'address' || value === 'ssh') edit({ kind: value })
          }}
        >
          {REACH_KINDS.map((kind) => (
            <RadioGroup.Item key={kind.id} value={kind.id} className="segment" disabled={busy}>
              {kind.label}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </Row>
      {draft.kind === 'address' ? (
        <Row label="New server address" description="A ws:// or wss:// address that reaches it.">
          <div className="inline-controls">
            <input
              className="text-input"
              aria-label="New server address"
              spellCheck={false}
              autoComplete="off"
              placeholder="wss://maru.example.com"
              value={draft.url}
              aria-invalid={draft.url.trim() !== '' && reachError !== null}
              onChange={(event) => edit({ url: event.target.value })}
            />
            {actions}
          </div>
        </Row>
      ) : (
        <>
          <Row
            label="ssh host"
            description="A host or an alias from your ssh config. It must sign in with a key, not a password."
          >
            <input
              className="text-input"
              aria-label="ssh host"
              spellCheck={false}
              autoComplete="off"
              placeholder="my-server"
              value={draft.host}
              aria-invalid={draft.host.trim() !== '' && sshHostError(draft.host.trim()) !== null}
              onChange={(event) => edit({ host: event.target.value })}
            />
          </Row>
          <Row
            label="Server port"
            description="Where Maru Server listens on loopback on that host."
          >
            <div className="inline-controls">
              <input
                className="text-input connection-port-input"
                aria-label="Server port"
                inputMode="numeric"
                spellCheck={false}
                autoComplete="off"
                value={draft.port}
                aria-invalid={serverPortError(Number(draft.port.trim())) !== null}
                onChange={(event) => edit({ port: event.target.value })}
              />
              {actions}
            </div>
          </Row>
        </>
      )}
      {error && (
        <div role="status">
          <StatusLine summary={{ tone: 'error', text: error }} />
        </div>
      )}
    </>
  )
}

function MaruServer({ api }: { api: MaruServerApi }) {
  const view = useMaruServerView(api)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Summary | null>(null)
  const [moving, setMoving] = useState(false)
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

  if (view.reach === null) {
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

  if (moving) {
    return (
      <Group title="Maru Server">
        <ChangeReach api={api} current={view.reach} onDone={() => setMoving(false)} />
      </Group>
    )
  }

  return (
    <Group title="Maru Server">
      <Row label="Server" description="Every bot in the sidebar runs on this server.">
        <div className="inline-controls">
          <span className="settings-value">{maruServerReachLabel(view.reach)}</span>
          <button type="button" className="text-button" onClick={() => setMoving(true)}>
            Change address
          </button>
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
