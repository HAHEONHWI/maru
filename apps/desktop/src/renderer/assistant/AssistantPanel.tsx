import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import type { AssistantApi } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import type { ConnectionApi } from '../../shared/connection'
import type { WorkersApi } from '../../shared/jobs'
import type { MemoryApi } from '../../shared/memory'
import type { ServerConnectorsApi } from '../../shared/server-connectors'
import type { ServerSettingsApi } from '../../shared/server-settings'
import type { SubscriptionsApi } from '../../shared/subscriptions'
import type { WorkspaceLayoutApi } from '../../shared/workspace-layout'
import { BotInfo } from './BotInfo'
import { CommandPalette } from './CommandPalette'
import { matchGlobalAppShortcut } from '../appShortcuts'
import { createAndOpenDocument, searchDocuments } from '../artifacts/commands'
import {
  AssistantContext,
  useAssistant,
  useAssistantState,
  type AssistantEnvironment,
} from './context'
import { Workspace } from '../workspace/Workspace'
import {
  flushWorkspaceLayout,
  startPaneWindows,
  startWorkspacePersistence,
} from '../workspace/workspaceStore'
import { RIGHT_RAIL_WIDTH, SIDEBAR_WIDTH } from './panelWidths'
import { sidebarFoldsForOpenRail, sidebarToggleAction } from './shellFit'
import { NewBotDialog } from './NewBotDialog'
import { RightRail } from './RightRail'
import { agentAppearanceStore } from './agentAppearance'
import { notificationSettingsStore } from './notificationPrefs'
import { appearanceStore, resolveTheme, useAppearance } from './settings'
import { Sidebar, type SettingsSection } from './Sidebar'
import { bindNewBotNav, bindSettingsNav } from './settingsNav'
import { createAssistantStore, selectAgents } from './store'
import { TitleBar } from './TitleBar'
import { ToastHost } from './ToastHost'
import { ReleaseUpdate } from './ReleaseUpdate'
import { UpdateNotice } from './UpdateNotice'
import { UiProvider } from './ui'
import { usePanelWidth } from './usePanelWidth'
import './fonts.css'
import './tokens.css'
import './panel.css'
import './motion.css'

const SettingsModal = lazy(() =>
  import('./SettingsModal').then((mod) => ({ default: mod.SettingsModal })),
)

type Overlay =
  | { kind: 'none' }
  | { kind: 'palette' }
  | { kind: 'new-bot'; template?: string }
  | { kind: 'bot-info'; agentId: string }
  | { kind: 'settings'; section: SettingsSection }

function useLayoutWidth(): number {
  const [width, setWidth] = useState(() => document.documentElement.clientWidth)
  useEffect(() => {
    const read = () => setWidth(document.documentElement.clientWidth)
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  return width
}

function Panel() {
  const { store, platform, versions, connection, workspaceLayout } = useAssistant()
  const state = useAssistantState()
  const [collapsed, setCollapsed] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [overlay, setOverlay] = useState<Overlay>({ kind: 'none' })
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const sidebar = usePanelWidth(SIDEBAR_WIDTH)
  const rightRail = usePanelWidth(RIGHT_RAIL_WIDTH)
  const appearance = useAppearance()
  const resolvedTheme = resolveTheme(appearance.theme)

  const layoutWidth = useLayoutWidth()
  const fit = {
    windowWidth: layoutWidth,
    sidebarWidth: sidebar.width,
    railWidth: rightRail.width,
    railOpen: state.rail.open,
    userCollapsed: collapsed,
  }
  const sidebarCollapsed = collapsed || sidebarFoldsForOpenRail(fit)
  const toggleSidebar = () => {
    if (sidebarToggleAction(fit) === 'expand-and-close-rail') {
      setCollapsed(false)
      store.dispatch({ type: 'rail-open', open: false })
      return
    }
    setCollapsed((value) => !value)
  }
  const collapseSidebarToRail = () => setCollapsed(true)
  const setSidebarWidth = (next: number) => {
    setCollapsed(false)
    sidebar.setWidth(next)
  }
  const resetSidebarWidth = () => {
    setCollapsed(false)
    sidebar.resetWidth()
  }

  useEffect(() => store.start(), [store])
  useEffect(() => appearanceStore.start(), [])
  useEffect(() => notificationSettingsStore.start(), [])
  useEffect(() => {
    let stop = () => {}
    void agentAppearanceStore.start().then((unsubscribe) => {
      stop = unsubscribe
    })
    return () => stop()
  }, [])
  useEffect(() => {
    if (!workspaceLayout) return
    let cancelled = false
    let stopPaneWindows = () => {}
    void startWorkspacePersistence(workspaceLayout).then(() => {
      if (cancelled) return
      if (window.maru?.paneWindows) stopPaneWindows = startPaneWindows(window.maru.paneWindows)
    })
    const onHide = () => {
      void flushWorkspaceLayout()
    }
    window.addEventListener('pagehide', onHide)
    return () => {
      cancelled = true
      stopPaneWindows()
      window.removeEventListener('pagehide', onHide)
      void flushWorkspaceLayout()
    }
  }, [workspaceLayout])
  useEffect(() => {
    const onMeasure = () => {
      store.dispatch({ type: 'rail-open', open: true })
      store.dispatch({ type: 'rail-tab', tab: 'runs' })
      void import('../runs/terminal/useGhosttyTerminal')
      void import('./Markdown')
      void import('./SettingsModal')
    }
    window.addEventListener('maru:measure-memory-active', onMeasure)
    return () => window.removeEventListener('maru:measure-memory-active', onMeasure)
  }, [store])

  useEffect(() => {
    const openBot = (slot: number) => {
      const agent = selectAgents(store.getState())[slot - 1]
      if (!agent) return
      setOverlay({ kind: 'none' })
      store.dispatch({ type: 'select-agent', agentId: agent.id })
    }
    const togglePalette = () => {
      setOverlay((current) => (current.kind === 'palette' ? { kind: 'none' } : { kind: 'palette' }))
    }

    const openSettingsShortcut = () => setOverlay({ kind: 'settings', section: 'general' })

    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchGlobalAppShortcut(event, platform)
      if (!shortcut) return
      event.preventDefault()
      switch (shortcut.type) {
        case 'settings':
          openSettingsShortcut()
          return
        case 'palette':
          togglePalette()
          return
        case 'new-document':
          setOverlay({ kind: 'none' })
          void createAndOpenDocument()
          return
        case 'search-documents':
          setOverlay({ kind: 'none' })
          searchDocuments()
          return
        case 'bot':
          openBot(shortcut.slot)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    const stopBrowser = window.maru?.browser?.onAppShortcut((shortcut) => {
      if (shortcut === 'palette') {
        togglePalette()
        return
      }
      if (shortcut === 'settings') {
        openSettingsShortcut()
        return
      }
      const bot = /^bot-([1-8])$/.exec(shortcut)
      if (bot) openBot(Number(bot[1]))
    })

    const stopMenu = window.maru?.appMenu?.onAction((action) => {
      if (action === 'settings') openSettingsShortcut()
    })

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      stopBrowser?.()
      stopMenu?.()
    }
  }, [store, platform])

  const openNewBot = () => setOverlay({ kind: 'new-bot' })
  const openSettings = (section: SettingsSection) => setOverlay({ kind: 'settings', section })

  useEffect(() => bindSettingsNav(openSettings), [])
  useEffect(() => bindNewBotNav((template) => setOverlay({ kind: 'new-bot', template })), [])

  useEffect(() => {
    let live = true
    void window.maru?.setup?.snapshot().then((snapshot) => {
      if (live && snapshot.openOnLaunch) openSettings('setup')
    })
    return () => {
      live = false
    }
  }, [])

  const openBotInfo = (agentId: string) => setOverlay({ kind: 'bot-info', agentId })
  const botInfoAgent =
    overlay.kind === 'bot-info'
      ? selectAgents(state).find((agent) => agent.id === overlay.agentId)
      : undefined
  const close = () => setOverlay({ kind: 'none' })

  const panelStyle = {
    '--sidebar-width': `${sidebar.width}px`,
    '--right-rail-width': `${rightRail.width}px`,
  } as CSSProperties

  return (
    <UiProvider container={root}>
      <div
        ref={setRoot}
        className="assistant"
        data-platform={platform}
        data-theme={resolvedTheme}
        data-material={appearance.material}
        data-sidebar={sidebarCollapsed ? 'collapsed' : 'expanded'}
        data-rail={state.rail.open ? 'open' : 'closed'}
        data-has-view={state.view ? 'true' : 'false'}
        data-resizing={resizing ? 'true' : undefined}
        style={panelStyle}
      >
        <TitleBar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
          onSearch={() => setOverlay({ kind: 'palette' })}
          onNewBot={openNewBot}
          onOpenBotInfo={openBotInfo}
        />
        <ToastHost />
        <UpdateNotice />
        <ReleaseUpdate />
        <div className="assistant-body">
          <Sidebar
            collapsed={sidebarCollapsed}
            onToggleCollapsed={toggleSidebar}
            onNewBot={openNewBot}
            onOpenSettings={openSettings}
            onOpenBotInfo={openBotInfo}
            width={sidebar.width}
            widthMin={sidebar.min}
            widthMax={sidebar.max}
            onWidthChange={setSidebarWidth}
            onWidthReset={resetSidebarWidth}
            onCollapseToRail={collapseSidebarToRail}
            onResizeDragChange={setResizing}
          />
          <Workspace
            onOpenConnection={() => openSettings('connection')}
            onNewBot={openNewBot}
            onOpenAccount={() => openSettings('account')}
          />
          <RightRail
            width={rightRail.width}
            widthMin={rightRail.min}
            widthMax={rightRail.max}
            onWidthChange={rightRail.setWidth}
            onWidthReset={rightRail.resetWidth}
            onResizeDragChange={setResizing}
          />
        </div>
        {overlay.kind === 'palette' && (
          <CommandPalette onClose={close} onOpenSettings={openSettings} />
        )}
        {overlay.kind === 'new-bot' && (
          <NewBotDialog onClose={close} initialTemplate={overlay.template} />
        )}
        {botInfoAgent && (
          <BotInfo agent={botInfoAgent} onClose={close} onOpenSettings={openSettings} />
        )}
        {overlay.kind === 'settings' && (
          <Suspense fallback={null}>
            <SettingsModal
              section={overlay.section}
              versions={versions}
              connection={connection}
              onSectionChange={openSettings}
              onClose={close}
            />
          </Suspense>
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
  workers?: WorkersApi | null
  subscriptions?: SubscriptionsApi | null
  serverSettings?: ServerSettingsApi | null
  serverConnectors?: ServerConnectorsApi | null
  workspaceLayout?: WorkspaceLayoutApi | null
}

export function AssistantApp({
  api,
  platform,
  versions,
  hasApprovals,
  connection,
  memory = null,
  workers = null,
  subscriptions = null,
  serverSettings = null,
  serverConnectors = null,
  workspaceLayout = null,
}: AppProps) {
  const [environment] = useState<AssistantEnvironment>(() => ({
    store: createAssistantStore(api),
    platform,
    versions,
    hasApprovals,
    connection,
    memory,
    workers,
    subscriptions,
    serverSettings,
    serverConnectors,
    workspaceLayout,
  }))
  return (
    <AssistantContext.Provider value={environment}>
      <Panel />
    </AssistantContext.Provider>
  )
}
