import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ConnectionState } from '../../shared/assistant'
import {
  applicableOverrides,
  controlAccess,
  type ControlAccess,
  type ControlsView,
  type SessionSettings,
  type SettingsPatch,
} from '../../shared/session-settings'
import { useAssistant } from './context'
import { chatDefaultsStore } from './settings'

export type Loaded =
  | { status: 'loading' }
  | { status: 'failed'; error: string }
  | { status: 'ready'; view: ControlsView; saving: boolean }

export type ChatControlsModel = {
  loaded: Loaded
  access: ControlAccess
  /** The chat's overrides; for a new chat, what its first send will create it with. */
  settings: SessionSettings
  error: string | null
  select(patch: SettingsPatch): void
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
  connection: ConnectionState,
): ChatControlsModel {
  const { store } = useAssistant()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [draft, setDraft] = useState<SessionSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const defaults = useSyncExternalStore(chatDefaultsStore.subscribe, chatDefaultsStore.get)
  const access = controlAccess(connection)
  const connected = connection.kind === 'connected'

  useEffect(() => {
    if (!agentId || !connected) return
    let live = true
    store.controls({ agentId, sessionKey }).then(
      (view) => live && setLoaded({ status: 'ready', view, saving: false }),
      (failure: unknown) => live && setLoaded({ status: 'failed', error: errorText(failure) }),
    )
    return () => {
      live = false
    }
  }, [store, agentId, sessionKey, connected])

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

  return { loaded, access, settings, error, select }
}
