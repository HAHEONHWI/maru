import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  applicableOverrides,
  controlAccess,
  type Availability,
  type ControlAccess,
  type ControlsView,
  type SessionSettings,
  type SettingsPatch,
} from '../../shared/session-settings'
import type { BotConnection } from './connection'
import { useAssistant } from './context'
import { chatDefaultsStore } from './settings'

export type Loaded =
  | { status: 'loading' }
  | { status: 'failed'; error: string }
  | { status: 'ready'; view: ControlsView; saving: boolean }

/** A line under a menu's choices, such as why its list is empty, with an optional Retry. */
export type MenuStatus = { tone: 'error' | 'notice'; text: string; onRetry?: () => void }

/** What the model menu says about its list: an error with Retry, a partial-list notice, or nothing. */
export function modelListStatus(loaded: Loaded, onRetry: () => void): MenuStatus | null {
  if (loaded.status === 'failed') {
    return { tone: 'error', text: `Couldn’t load models. ${loaded.error}`, onRetry }
  }
  if (loaded.status !== 'ready') return null
  if (loaded.view.modelsError) {
    return { tone: 'error', text: `Couldn’t load models. ${loaded.view.modelsError}`, onRetry }
  }
  if (loaded.view.modelsNotice) return { tone: 'notice', text: loaded.view.modelsNotice, onRetry }
  return null
}

export type ChatControlsModel = {
  loaded: Loaded
  access: ControlAccess
  /** Where the chat's settings live, named in the Full access confirmation and menu details. */
  host: 'Gateway' | 'Maru Server'
  /** The chat's overrides; for a new chat, what its first send will create it with. */
  settings: SessionSettings
  error: string | null
  select(patch: SettingsPatch): void
  /** Reads the controls again; `refresh` asks the Gateway to rebuild its model catalog. */
  reload(refresh?: boolean): void
  /** Reads the controls again in the background and keeps the current list until it answers. */
  revalidate(): void
}

function serverAccess(connected: boolean): ControlAccess {
  const state: Availability = connected
    ? { ok: true }
    : { ok: false, reason: 'Connect to Maru Server to change this.' }
  return { model: state, thinking: state, permission: state, fullAccess: state }
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '')
}

/**
 * Model, effort, and permission for one chat. An existing chat reads and writes the
 * Gateway; a new chat keeps its choices here until its first send creates it.
 */
export function useChatControls(
  agentId: string | null,
  sessionKey: string | null,
  link: BotConnection,
): ChatControlsModel {
  const { store } = useAssistant()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [draft, setDraft] = useState<SessionSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const defaults = useSyncExternalStore(chatDefaultsStore.subscribe, chatDefaultsStore.get)
  const access =
    link.backend === 'maru-server' ? serverAccess(link.connected) : controlAccess(link.connection)
  const connected = link.connected

  // Bumped by Retry; `refresh` rides along so only an explicit retry rebuilds the catalog.
  const [attempt, setAttempt] = useState({ count: 0, refresh: false })

  useEffect(() => {
    if (!agentId || !connected) return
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
  }, [store, agentId, sessionKey, connected, attempt])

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
      : applicableOverrides(draft ?? defaults, loaded.view, access)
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
    store.patchSession(sessionKey, patch).then(
      (result) => {
        setLoaded({ status: 'ready', view: result.ok ? result.view : previous, saving: false })
        if (!result.ok) setError(`Could not change this chat: ${result.error}`)
      },
      (failure: unknown) => {
        setLoaded({ status: 'ready', view: previous, saving: false })
        setError(`Could not change this chat: ${errorText(failure)}`)
      },
    )
  }

  const host = link.backend === 'maru-server' ? 'Maru Server' : 'Gateway'
  return { loaded, access, host, settings, error, select, reload, revalidate }
}
