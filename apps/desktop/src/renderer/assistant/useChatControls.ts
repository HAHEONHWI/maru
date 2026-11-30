import { useEffect, useState } from 'react'
import {
  controlAccess,
  type ControlAccess,
  type ControlsView,
  type SessionSettings,
  type SettingsPatch,
} from '../../shared/session-settings'
import { t } from '../i18n'
import type { BotConnection } from './connection'
import { useAssistant, useAssistantSelector } from './context'

export type Loaded =
  | { status: 'loading' }
  | { status: 'failed'; error: string }
  | { status: 'ready'; view: ControlsView; saving: boolean }

export type MenuStatus = { tone: 'error' | 'notice'; text: string; onRetry?: () => void }

export function modelListStatus(loaded: Loaded, onRetry: () => void): MenuStatus | null {
  if (loaded.status === 'failed') {
    return { tone: 'error', text: t('composer.modelsLoadFailed', { error: loaded.error }), onRetry }
  }
  if (loaded.status !== 'ready') return null
  if (loaded.view.modelsError) {
    return {
      tone: 'error',
      text: t('composer.modelsLoadFailed', { error: loaded.view.modelsError }),
      onRetry,
    }
  }
  if (loaded.view.modelsNotice) return { tone: 'notice', text: loaded.view.modelsNotice, onRetry }
  return null
}

export type ChatControlsModel = {
  loaded: Loaded
  access: ControlAccess
  host: 'Maru Server'
  settings: SessionSettings
  error: string | null
  select(patch: SettingsPatch): void
  reload(refresh?: boolean): void
  revalidate(): void
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

export function useChatControls(
  agentId: string | null,
  sessionKey: string | null,
  link: BotConnection,
): ChatControlsModel {
  const { store } = useAssistant()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [draft, setDraft] = useState<SessionSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const access = controlAccess(link.connected)
  const connected = link.connected
  const pendingCreate = useAssistantSelector(
    (state) =>
      agentId !== null &&
      !state.index.agents.some((agent) => agent.id === agentId) &&
      state.optimistic.placeholders.some((agent) => agent.id === agentId),
  )

  const [attempt, setAttempt] = useState({ count: 0, refresh: false })

  useEffect(() => {
    if (!agentId || !connected || pendingCreate) return
    let live = true
    const target = attempt.refresh
      ? { agentId, sessionKey, refresh: true }
      : { agentId, sessionKey }
    store.controls(target).then(
      (view) => live && setLoaded({ status: 'ready', view, saving: false }),
      (failure: unknown) => live && setLoaded({ status: 'failed', error: errorText(failure) }),
    )
    return () => {
      live = false
    }
  }, [store, agentId, sessionKey, connected, pendingCreate, attempt])

  const reload = (refresh = false) => {
    setError(null)
    setLoaded({ status: 'loading' })
    setAttempt((previous) => ({ count: previous.count + 1, refresh }))
  }

  const revalidate = () => {
    if (!agentId || !connected || loaded.status !== 'ready' || loaded.saving) return
    store.controls({ agentId, sessionKey }).then(
      (view) =>
        setLoaded((current) =>
          current.status === 'ready' && !current.saving
            ? { status: 'ready', view, saving: false }
            : current,
        ),
      () => undefined,
    )
  }

  let settings: SessionSettings = { model: null, thinkingLevel: null, permissionMode: null }
  if (loaded.status === 'ready') {
    settings = sessionKey
      ? loaded.view.settings
      : (draft ?? { model: null, thinkingLevel: null, permissionMode: null })
  }

  const select = (patch: SettingsPatch) => {
    if (loaded.status !== 'ready' || loaded.saving) return
    setError(null)
    if (!sessionKey) {
      setDraft({ ...settings, ...patch })
      return
    }
    const previous = loaded.view
    setLoaded({
      status: 'ready',
      view: { ...previous, settings: { ...previous.settings, ...patch } },
      saving: true,
    })
    store.patchSession(sessionKey, patch, previous).then(
      (result) => {
        setLoaded({ status: 'ready', view: result.ok ? result.view : previous, saving: false })
        if (!result.ok) setError(t('composer.chatChangeFailed', { error: result.error }))
      },
      (failure: unknown) => {
        setLoaded({ status: 'ready', view: previous, saving: false })
        setError(t('composer.chatChangeFailed', { error: errorText(failure) }))
      },
    )
  }

  return { loaded, access, host: 'Maru Server', settings, error, select, reload, revalidate }
}
