import { useEffect, useState } from 'react'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import type { MemoryApi } from '../../shared/memory'
import { CommandPalette } from './CommandPalette'
import {
  AGENT_SHORTCUT_COUNT,
  AssistantContext,
  hasModifier,
  useAssistant,
  useAssistantState,
  type AssistantEnvironment,
} from './context'
import { Conversation } from './Conversation'
import { RightRail } from './RightRail'
import { agentAppearanceStore } from './agentAppearance'
import { appearanceStore } from './settings'
import { SettingsModal } from './SettingsModal'
import { Sidebar, type SettingsSection } from './Sidebar'
import { createAssistantStore, selectAgents, type AssistantState } from './store'
import { TitleBar } from './TitleBar'
import { UiProvider } from './ui'
import './tokens.css'
import './panel.css'

type Overlay =
  { kind: 'none' } | { kind: 'palette' } | { kind: 'settings'; section: SettingsSection }

function newChatTarget(state: AssistantState): string | null {
  const view = state.view
  if (view?.kind === 'agent') return view.agentId
  return selectAgents(state)[0]?.id ?? null
}

function Panel() {
  const { store, platform, versions, connection } = useAssistant()
  const state = useAssistantState()
  const [collapsed, setCollapsed] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>({ kind: 'none' })
  const [root, setRoot] = useState<HTMLDivElement | null>(null)

  useEffect(() => store.start(), [store])
  useEffect(() => appearanceStore.start(), [])
  useEffect(() => {
    let stop = () => {}
    void agentAppearanceStore.start().then((unsubscribe) => {
      stop = unsubscribe
    })
    return () => stop()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!hasModifier(event, platform) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOverlay((current) =>
          current.kind === 'palette' ? { kind: 'none' } : { kind: 'palette' },
        )
        return
      }
      const slot = Number(event.key)
      if (!Number.isInteger(slot) || slot < 1 || slot > AGENT_SHORTCUT_COUNT) return
      const agent = selectAgents(store.getState())[slot - 1]
      if (!agent) return
      event.preventDefault()
      setOverlay({ kind: 'none' })
      store.dispatch({ type: 'select-agent', agentId: agent.id })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [store, platform])

  const newChat = () => {
    const agentId = newChatTarget(store.getState())
    if (agentId) store.dispatch({ type: 'new-chat', agentId })
  }
  const openSettings = (section: SettingsSection) => setOverlay({ kind: 'settings', section })
  const close = () => setOverlay({ kind: 'none' })

  return (
    <UiProvider container={root}>
      <div
        ref={setRoot}
        className="assistant"
        data-platform={platform}
        data-sidebar={collapsed ? 'collapsed' : 'expanded'}
        data-rail={state.rail.open ? 'open' : 'closed'}
        data-has-view={state.view ? 'true' : 'false'}
      >
        <TitleBar
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((value) => !value)}
          onSearch={() => setOverlay({ kind: 'palette' })}
          onNewChat={newChat}
        />
        <div className="assistant-body">
          <Sidebar collapsed={collapsed} onOpenSettings={openSettings} />
          <Conversation onOpenConnection={() => openSettings('connection')} />
          {state.rail.open && <RightRail />}
        </div>
        {overlay.kind === 'palette' && (
          <CommandPalette onClose={close} onNewChat={newChat} onOpenSettings={openSettings} />
        )}
        {overlay.kind === 'settings' && (
          <SettingsModal
            section={overlay.section}
            versions={versions}
            connection={connection}
            onSectionChange={openSettings}
            onClose={close}
          />
        )}
      </div>
    </UiProvider>
  )
}

type AppProps = {
  api: AssistantApi
  platform: string
  versions: MaruBridge['versions'] | null
  hasApprovals: boolean
  connection: ConnectionApi | null
  memory?: MemoryApi | null
}

export function AssistantApp({
  api,
  platform,
  versions,
  hasApprovals,
  connection,
  memory = null,
}: AppProps) {
  const [environment] = useState<AssistantEnvironment>(() => ({
    store: createAssistantStore(api),
    platform,
    versions,
    hasApprovals,
    connection,
    memory,
  }))
  return (
    <AssistantContext.Provider value={environment}>
      <Panel />
    </AssistantContext.Provider>
  )
}
