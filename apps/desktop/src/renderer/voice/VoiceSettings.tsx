import { useEffect, useId, useState, type FormEvent } from 'react'
import type { FeatureMissing, VoiceEngineState } from '@chaeyn/maru-protocol'
import type { VoiceApi, VoiceResult, VoiceStatus } from '../../shared/voice'
import { useT, type MessageKey } from '../i18n'
import { openLinkInBrowserPane } from '../links/openLink'
import { UpdateNeeded } from '../update/UpdateNeeded'
import { useServerFeature } from '../update/useServerFeature'
import { voiceApi } from './client'
import { engineName } from './engines'
import { VOICE_GUIDE_URL } from './VoiceButton'
import './voice.css'

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; status: VoiceStatus }
  | { state: 'outdated'; missing: FeatureMissing }
  | { state: 'failed'; error: string }

const URL_PATTERN = /^https?:\/\/\S+$/

const KIND = { stt: 'voice.kind.stt', tts: 'voice.kind.tts' } as const satisfies Record<
  'stt' | 'tts',
  MessageKey
>

const BACKENDS: Readonly<Record<string, MessageKey>> = {
  local: 'voice.backend.local',
  'gpu-server': 'voice.backend.gpuServer',
  api: 'voice.backend.api',
}

const REASONS: Readonly<Record<string, MessageKey>> = {
  not_installed: 'voice.state.notInstalled',
  no_model: 'voice.state.noModel',
  not_chosen: 'voice.state.notChosen',
  unreachable: 'voice.state.unreachable',
}

function stateKey({ ready, reason }: VoiceEngineState): MessageKey {
  if (ready) return 'voice.state.ready'
  return (reason && REASONS[reason]) || 'voice.state.notReady'
}

function toneOf({ ready, reason }: VoiceEngineState): 'ok' | 'muted' | undefined {
  if (ready) return 'ok'
  return reason === 'not_chosen' ? 'muted' : undefined
}

function loadedOf(result: VoiceResult<VoiceStatus>): Loaded {
  if (result.ok) return { state: 'ready', status: result.value }
  if (result.code === 'outdated') return { state: 'outdated', missing: result.missing }
  return { state: 'failed', error: result.error }
}

export function VoiceSettings() {
  const t = useT()
  const feature = useServerFeature('voice.status')
  if (feature.kind === 'checking') return <p className="settings-lede">{t('common.loading')}</p>
  if (feature.kind === 'missing') return <Outdated missing={feature.missing} />
  const api = voiceApi()
  return api ? <VoicePanel api={api} /> : null
}

function Outdated({ missing }: { missing: FeatureMissing }) {
  const t = useT()
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{t('voice.section')}</h4>
      <div className="settings-card voice-outdated">
        <UpdateNeeded missing={missing} />
      </div>
    </section>
  )
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p className="status-line" data-tone="error" role="alert">
      <span className="status-line-dot" aria-hidden="true" />
      <span>{text}</span>
    </p>
  )
}

function VoicePanel({ api }: { api: VoiceApi }) {
  const t = useT()
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let live = true
    void api.status().then((result) => {
      if (live) setLoaded(loadedOf(result))
    })
    return () => {
      live = false
    }
  }, [api])

  const checkAgain = async () => {
    setChecking(true)
    setLoaded(loadedOf(await api.status()))
    setChecking(false)
  }

  if (loaded.state === 'loading') return <p className="settings-lede">{t('common.loading')}</p>
  if (loaded.state === 'outdated') return <Outdated missing={loaded.missing} />
  if (loaded.state === 'failed') {
    return (
      <section className="settings-group">
        <h4 className="settings-group-title">{t('voice.engines.title')}</h4>
        <ErrorLine text={t('voice.engines.loadFailed', { error: loaded.error })} />
        <div className="inline-controls voice-engine-actions">
          <button
            type="button"
            className="text-button"
            disabled={checking}
            onClick={() => void checkAgain()}
          >
            {t('voice.engines.checkAgain')}
          </button>
        </div>
      </section>
    )
  }

  const { status } = loaded
  const engines = [
    ...status.stt.map((engine) => ({ kind: 'stt' as const, engine })),
    ...(status.tts ?? []).map((engine) => ({ kind: 'tts' as const, engine })),
  ]

  return (
    <>
      <GpuServer
        key={status.gpuServer ?? ''}
        saved={status.gpuServer ?? null}
        onSave={async (url) => {
          const result = await api.setGpu(url)
          if (result.ok || result.code === 'outdated') setLoaded(loadedOf(result))
          return result.ok ? null : result.error
        }}
      />
      <section className="settings-group">
        <h4 className="settings-group-title">{t('voice.engines.title')}</h4>
        <ul className="settings-card voice-engines" aria-label={t('voice.engines.list')}>
          {engines.map(({ kind, engine }) => (
            <EngineRow key={`${kind}:${engine.engine}`} kind={kind} engine={engine} />
          ))}
        </ul>
        <p className="settings-lede voice-order">{t('voice.engines.order')}</p>
        <div className="inline-controls voice-engine-actions">
          <button
            type="button"
            className="text-button"
            disabled={checking}
            onClick={() => void checkAgain()}
          >
            {t('voice.engines.checkAgain')}
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => openLinkInBrowserPane(VOICE_GUIDE_URL)}
          >
            {t('composer.voice.guide')}
          </button>
        </div>
      </section>
    </>
  )
}

function EngineRow({ kind, engine }: { kind: keyof typeof KIND; engine: VoiceEngineState }) {
  const t = useT()
  const backend = BACKENDS[engine.backend]
  return (
    <li className="settings-row voice-engine" data-engine={engine.engine}>
      <div className="settings-row-text">
        <span className="settings-row-label">{engineName(engine.engine)}</span>
        <span className="settings-row-description">
          {t(KIND[kind])} · {backend ? t(backend) : engine.backend}
        </span>
      </div>
      <span className="status-line voice-engine-state" data-tone={toneOf(engine)}>
        <span className="status-line-dot" aria-hidden="true" />
        <span>{t(stateKey(engine))}</span>
      </span>
    </li>
  )
}

function GpuServer({
  saved,
  onSave,
}: {
  saved: string | null
  onSave(url: string | null): Promise<string | null>
}) {
  const t = useT()
  const id = useId()
  const [address, setAddress] = useState(saved ?? '')
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const save = async (url: string | null) => {
    setBusy(true)
    setFailure(null)
    const error = await onSave(url)
    setBusy(false)
    if (error) setFailure(t('voice.gpu.failed', { error }))
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const url = address.trim()
    if (!URL_PATTERN.test(url)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    void save(url)
  }

  const trimmed = address.trim()
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{t('voice.gpu.title')}</h4>
      <p className="settings-lede">{t('voice.intro')}</p>
      <form className="settings-card voice-gpu" noValidate onSubmit={submit}>
        <label className="voice-field-label" htmlFor={`${id}-url`}>
          {t('voice.gpu.label')}
        </label>
        <p className="voice-note">{t('voice.gpu.about')}</p>
        <div className="voice-gpu-row">
          <input
            id={`${id}-url`}
            className="text-input voice-input"
            type="url"
            inputMode="url"
            placeholder="http://gpu-box:8000"
            autoComplete="off"
            spellCheck={false}
            value={address}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => {
              setAddress(event.target.value)
              setInvalid(false)
            }}
          />
          {saved && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void save(null)}
            >
              {t('common.remove')}
            </button>
          )}
          <button
            type="submit"
            className="text-button"
            data-variant="primary"
            disabled={busy || trimmed === '' || trimmed === saved}
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
        {invalid && (
          <p id={`${id}-error`} className="voice-field-error" role="alert">
            {t('voice.gpu.invalid')}
          </p>
        )}
      </form>
      {failure && <ErrorLine text={failure} />}
    </section>
  )
}
