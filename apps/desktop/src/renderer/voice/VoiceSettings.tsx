import * as RadioGroup from '@radix-ui/react-radio-group'
import * as Switch from '@radix-ui/react-switch'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type {
  FeatureMissing,
  VoiceBuiltinState,
  VoiceEngineState,
  VoiceExternalState,
  VoiceTtsVoice,
} from '@chaeyn/maru-protocol'
import type { VoiceApi, VoiceExternalInput, VoiceResult, VoiceStatus } from '../../shared/voice'
import { Row } from '../assistant/ui'
import { useT } from '../i18n'
import { openLinkInBrowserPane } from '../links/openLink'
import { UpdateNeeded } from '../update/UpdateNeeded'
import { useServerFeature } from '../update/useServerFeature'
import { SecretInput } from '../websearch/WebSearchSettings'
import '../websearch/websearch.css'
import { voiceApi } from './client'
import { sharedReadAloud } from './sharedReadAloud'
import { VOICE_GUIDE_URL } from './VoiceButton'
import { readRepliesAloudStore, useReadRepliesAloud } from './voicePrefs'
import './voice.css'

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; status: VoiceStatus }
  | { state: 'outdated'; missing: FeatureMissing }
  | { state: 'failed'; error: string }

type Choice = 'builtin' | 'external'

const SPEAKERS = ['seoyeon', 'minjun'] as const satisfies readonly VoiceTtsVoice[]

const URL_PATTERN = /^https?:\/\/\S+$/
const INSTALL_POLL_MS = 1_000

function loadedOf(result: VoiceResult<VoiceStatus>): Loaded {
  if (result.ok) return { state: 'ready', status: result.value }
  if (result.code === 'outdated') return { state: 'outdated', missing: result.missing }
  return { state: 'failed', error: result.error }
}

function megabytes(bytes: number): string {
  return String(Math.round(bytes / 1_000_000))
}

export function VoiceSettings() {
  const t = useT()
  const feature = useServerFeature('voice.status')
  if (feature.kind === 'checking') return <p className="settings-lede">{t('common.loading')}</p>
  if (feature.kind === 'missing') return <Outdated missing={feature.missing} />
  const api = voiceApi()
  return api ? <VoicePanel api={api} /> : null
}

function Outdated({
  missing,
  title = 'voice.section',
}: {
  missing: FeatureMissing
  title?: 'voice.section' | 'voice.engine.title'
}) {
  const t = useT()
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{t(title)}</h4>
      <div className="settings-card voice-outdated">
        <UpdateNeeded missing={missing} />
      </div>
    </section>
  )
}

function StatusLine({ tone, text }: { tone: 'ok' | 'muted' | 'error' | undefined; text: string }) {
  return (
    <p className="status-line" data-tone={tone} role={tone === 'error' ? 'alert' : undefined}>
      <span className="status-line-dot" aria-hidden="true" />
      <span>{text}</span>
    </p>
  )
}

function VoicePanel({ api }: { api: VoiceApi }) {
  const t = useT()
  const ttsFeature = useServerFeature('voice.tts.open')
  const installFeature = useServerFeature('voice.install')
  const speakerFeature = useServerFeature('voice.tts.voice.set')
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [notice, setNotice] = useState<string | null>(null)

  const apply = (result: VoiceResult<VoiceStatus>) => {
    if (result.ok && result.value.notice) setNotice(result.value.notice)
    setLoaded(loadedOf(result))
  }

  useEffect(() => {
    let live = true
    void api.status().then((result) => {
      if (!live) return
      if (result.ok && result.value.notice) setNotice(result.value.notice)
      setLoaded(loadedOf(result))
    })
    return () => {
      live = false
    }
  }, [api])

  const installing = loaded.state === 'ready' && loaded.status.builtin?.phase === 'installing'
  useEffect(() => {
    if (!installing) return
    let live = true
    const timer = setTimeout(() => {
      void api.status().then((result) => {
        if (live) setLoaded(loadedOf(result))
      })
    }, INSTALL_POLL_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, installing, loaded])

  const reload = async () => apply(await api.status())

  if (loaded.state === 'loading') return <p className="settings-lede">{t('common.loading')}</p>
  if (loaded.state === 'outdated') return <Outdated missing={loaded.missing} />
  if (loaded.state === 'failed') {
    return (
      <section className="settings-group">
        <h4 className="settings-group-title">{t('voice.engine.title')}</h4>
        <StatusLine tone="error" text={t('voice.engine.loadFailed', { error: loaded.error })} />
        <div className="inline-controls voice-actions">
          <button type="button" className="text-button" onClick={() => void reload()}>
            {t('voice.engine.checkAgain')}
          </button>
        </div>
      </section>
    )
  }

  const { status } = loaded
  const showPlayback = ttsFeature.kind === 'ready' && status.tts !== undefined
  return (
    <>
      {showPlayback && (
        <PlaybackSettings
          speaker={
            speakerFeature.kind === 'missing'
              ? speakerFeature.missing
              : (status.ttsVoice ?? 'seoyeon')
          }
          onSpeaker={async (voice) => {
            const result = await api.setVoice(voice)
            if (result.ok) apply(result)
            return result.ok ? null : result.error
          }}
        />
      )}
      {installFeature.kind === 'missing' ? (
        <Outdated missing={installFeature.missing} title="voice.engine.title" />
      ) : (
        <EngineSettings
          key={status.external?.url ?? ''}
          status={status}
          notice={notice}
          onInstall={async () => {
            const result = await api.install()
            apply(result)
            return result.ok ? null : result.error
          }}
          onExternal={async (input) => {
            const result = await api.setExternal(input)
            if (result.ok || result.code === 'outdated') apply(result)
            return result.ok ? null : result.error
          }}
          onCheck={reload}
        />
      )}
    </>
  )
}

function PlaybackSettings({
  speaker,
  onSpeaker,
}: {
  speaker: string | FeatureMissing
  onSpeaker(voice: VoiceTtsVoice): Promise<string | null>
}) {
  const t = useT()
  const enabled = useReadRepliesAloud()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const choose = async (voice: VoiceTtsVoice) => {
    setBusy(true)
    setFailure(null)
    const error = await onSpeaker(voice)
    setBusy(false)
    if (error) setFailure(t('voice.speaker.failed', { error }))
  }
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{t('voice.playback.title')}</h4>
      <p className="settings-lede">{t('voice.intro')}</p>
      <div className="settings-card">
        <Row label={t('voice.autoRead.label')} description={t('voice.autoRead.description')}>
          <Switch.Root
            className="switch"
            checked={enabled}
            onCheckedChange={(next) => {
              readRepliesAloudStore.set(next)
              if (!next) sharedReadAloud()?.stop()
            }}
            aria-label={t('voice.autoRead.label')}
          >
            <Switch.Thumb className="switch-thumb" />
          </Switch.Root>
        </Row>
        {typeof speaker === 'string' ? (
          <Row label={t('voice.speaker.label')} description={t('voice.speaker.description')}>
            <RadioGroup.Root
              className="segmented"
              aria-label={t('voice.speaker.label')}
              orientation="horizontal"
              value={speaker}
              onValueChange={(value) => {
                const voice = SPEAKERS.find((known) => known === value)
                if (voice) void choose(voice)
              }}
            >
              {SPEAKERS.map((voice) => (
                <RadioGroup.Item key={voice} value={voice} className="segment" disabled={busy}>
                  {t(`voice.speaker.${voice}`)}
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </Row>
        ) : (
          <div className="settings-row voice-speaker-outdated">
            <div className="settings-row-text">
              <span className="settings-row-label">{t('voice.speaker.label')}</span>
              <UpdateNeeded missing={speaker} />
            </div>
          </div>
        )}
      </div>
      {failure && <StatusLine tone="error" text={failure} />}
    </section>
  )
}

function EngineSettings({
  status,
  notice,
  onInstall,
  onExternal,
  onCheck,
}: {
  status: VoiceStatus
  notice: string | null
  onInstall(): Promise<string | null>
  onExternal(input: VoiceExternalInput): Promise<string | null>
  onCheck(): Promise<void>
}) {
  const t = useT()
  const saved = status.external ?? null
  const [choice, setChoice] = useState<Choice>(saved ? 'external' : 'builtin')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const choose = async (next: Choice) => {
    setChoice(next)
    setFailure(null)
    if (next === 'external' || saved === null) return
    setBusy(true)
    const error = await onExternal({ url: null })
    setBusy(false)
    if (error) {
      setChoice('external')
      setFailure(t('voice.external.failed', { error }))
    }
  }

  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{t('voice.engine.title')}</h4>
      <div className="settings-card voice-engine-card">
        <Row label={t('voice.engine.label')} description={t('voice.engine.description')}>
          <RadioGroup.Root
            className="segmented"
            aria-label={t('voice.engine.label')}
            orientation="horizontal"
            value={choice}
            onValueChange={(value) => {
              if (value === 'builtin' || value === 'external') void choose(value)
            }}
          >
            <RadioGroup.Item value="builtin" className="segment" disabled={busy}>
              {t('voice.engine.builtin')}
            </RadioGroup.Item>
            <RadioGroup.Item value="external" className="segment" disabled={busy}>
              {t('voice.engine.external')}
            </RadioGroup.Item>
          </RadioGroup.Root>
        </Row>
        <BuiltinRow
          state={status.builtin ?? { phase: 'installed' }}
          fallback={choice === 'external'}
          onInstall={onInstall}
        />
        {choice === 'external' && (
          <ExternalForm
            saved={saved}
            engine={status.stt.find((engine) => engine.backend === 'external')}
            onSave={async (input) => {
              setFailure(null)
              const error = await onExternal(input)
              if (error) setFailure(t('voice.external.failed', { error }))
              return error === null
            }}
            onCheck={onCheck}
          />
        )}
      </div>
      {notice === 'soniox_removed' && (
        <StatusLine tone="muted" text={t('voice.notice.sonioxRemoved')} />
      )}
      {failure && <StatusLine tone="error" text={failure} />}
      <div className="inline-controls voice-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => openLinkInBrowserPane(VOICE_GUIDE_URL)}
        >
          {t('composer.voice.guide')}
        </button>
      </div>
    </section>
  )
}

function BuiltinRow({
  state,
  fallback,
  onInstall,
}: {
  state: VoiceBuiltinState
  fallback: boolean
  onInstall(): Promise<string | null>
}) {
  const t = useT()
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const install = async () => {
    setStarting(true)
    setFailure(null)
    const error = await onInstall()
    setStarting(false)
    if (error) setFailure(error)
  }
  const done = state.done ?? 0
  const total = state.total ?? 0
  return (
    <div className="settings-row voice-builtin" data-phase={state.phase}>
      <div className="settings-row-text">
        <span className="settings-row-label">{t('voice.builtin.label')}</span>
        <span className="settings-row-description">
          {t(fallback ? 'voice.builtin.fallback' : 'voice.builtin.description')}
        </span>
        {state.phase === 'installing' && (
          <>
            <progress
              className="voice-progress"
              max={total || 1}
              value={done}
              aria-label={t('voice.builtin.installing')}
            />
            <span className="settings-row-description">
              {t('voice.builtin.progress', { done: megabytes(done), total: megabytes(total) })}
            </span>
          </>
        )}
        {state.phase === 'failed' && (
          <StatusLine tone="error" text={t('voice.builtin.failed', { error: state.error ?? '' })} />
        )}
        {failure && (
          <StatusLine tone="error" text={t('voice.builtin.failed', { error: failure })} />
        )}
      </div>
      <div className="settings-row-control">
        {state.phase === 'installed' && (
          <span className="status-line voice-state" data-tone="ok">
            <span className="status-line-dot" aria-hidden="true" />
            <span>{t('voice.builtin.installed')}</span>
          </span>
        )}
        {state.phase === 'unsupported' && (
          <span className="status-line voice-state" data-tone="muted">
            <span className="status-line-dot" aria-hidden="true" />
            <span>{t('voice.builtin.unsupported')}</span>
          </span>
        )}
        {state.phase === 'installing' && (
          <span className="status-line voice-state">
            <span className="spinner" aria-hidden="true" />
            <span>{t('voice.builtin.installing')}</span>
          </span>
        )}
        {(state.phase === 'missing' || state.phase === 'failed') && (
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={starting}
            onClick={() => void install()}
          >
            {t(state.phase === 'failed' ? 'common.retry' : 'voice.builtin.install')}
          </button>
        )}
      </div>
    </div>
  )
}

function ExternalForm({
  saved,
  engine,
  onSave,
  onCheck,
}: {
  saved: VoiceExternalState | null
  engine: VoiceEngineState | undefined
  onSave(input: VoiceExternalInput): Promise<boolean>
  onCheck(): Promise<void>
}) {
  const t = useT()
  const id = useId()
  const key = useRef<HTMLInputElement>(null)
  const [address, setAddress] = useState(saved?.url ?? '')
  const [keyFilled, setKeyFilled] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)

  const save = async (input: VoiceExternalInput) => {
    setBusy(true)
    const ok = await onSave(input)
    setBusy(false)
    if (ok && key.current) {
      key.current.value = ''
      setKeyFilled(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const url = address.trim()
    if (!URL_PATTERN.test(url)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    const apiKey = key.current?.value.trim() ?? ''
    void save(apiKey ? { url, apiKey } : { url })
  }

  const trimmed = address.trim()
  const unchanged = trimmed === (saved?.url ?? '') && !keyFilled
  return (
    <form className="voice-external" noValidate onSubmit={submit}>
      <label className="voice-field-label" htmlFor={`${id}-url`}>
        {t('voice.external.address')}
      </label>
      <p className="voice-note">{t('voice.external.about')}</p>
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
      {invalid && (
        <p id={`${id}-error`} className="voice-field-error" role="alert">
          {t('voice.external.invalid')}
        </p>
      )}
      <label className="voice-field-label" htmlFor={`${id}-key`}>
        {t(saved?.keySaved ? 'voice.external.replaceKey' : 'voice.external.key')}
      </label>
      <div className="voice-external-row">
        <SecretInput
          id={`${id}-key`}
          label={t(saved?.keySaved ? 'voice.external.replaceKey' : 'voice.external.key')}
          invalid={false}
          inputRef={key}
          onFilled={setKeyFilled}
        />
        <button
          type="submit"
          className="text-button"
          data-variant="primary"
          disabled={busy || trimmed === '' || unchanged}
        >
          {busy ? t('common.saving') : t('common.save')}
        </button>
      </div>
      {saved && (
        <div className="voice-external-row">
          <ExternalState engine={engine} keySaved={saved.keySaved} />
          {saved.keySaved && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void save({ url: saved.url, apiKey: null })}
            >
              {t('voice.external.removeKey')}
            </button>
          )}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => void onCheck()}
          >
            {t('voice.engine.checkAgain')}
          </button>
        </div>
      )}
    </form>
  )
}

function ExternalState({
  engine,
  keySaved,
}: {
  engine: VoiceEngineState | undefined
  keySaved: boolean
}) {
  const t = useT()
  const reachable = engine?.ready === true
  const text = t(reachable ? 'voice.external.reachable' : 'voice.external.unreachable')
  return (
    <span className="status-line voice-state" data-tone={reachable ? 'ok' : undefined}>
      <span className="status-line-dot" aria-hidden="true" />
      <span>{keySaved ? `${text} · ${t('voice.external.keySaved')}` : text}</span>
    </span>
  )
}
