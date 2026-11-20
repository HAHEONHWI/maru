/**
 * Small command-palette action registry (spec 0013 / #121).
 * Later features register rows with `registerPaletteAction` instead of
 * editing CommandPalette's switch statements.
 */

import type { IconName } from './icons'
import type { SettingsSection } from './Sidebar'
import { appearanceStore, type ThemePreference, type WindowMaterial } from './settings'
import { requestNewRun } from '../runs/launchRequests'
import { openNewTerminal } from '../runs/newTerminal'
import { paneShortcutLabels } from '../workspace/workspaceKeys'
import {
  closeWorkspacePane,
  cycleTab,
  detachTab,
  focusNeighborPane,
  focusPane,
  getWorkspaceState,
  mergePaneIntoTabs,
  moveFocusedPane,
  openNewTab,
  openUrlInPane,
  requestClosePane,
  requestDockAllPoppedOut,
  requestPopOut,
  resetLayout,
  splitFocusedPane,
  toggleMaximizeFocused,
} from '../workspace/workspaceStore'
import { findPane, findTabGroup, listTabGroups } from '../workspace/splitTree'
import { focusPaneContent } from '../workspace/focusPaneContent'
import { selectAgents, type AssistantStore } from './store'

export type PaletteActionGroup = 'workspace' | 'open' | 'settings'

export type PaletteNestedKind = 'focus-pane' | 'move-pane' | 'open-session' | 'open-url'

export type PaletteActionContext = {
  readonly platform: string
  readonly store: AssistantStore
  readonly openSettings: (section: SettingsSection) => void
  readonly browserHistoryClear: (() => Promise<unknown>) | null
}

export type PaletteAction = {
  readonly id: string
  readonly group: PaletteActionGroup
  readonly title: string
  readonly icon: IconName
  /** Extra match strings (beyond title). */
  readonly keywords?: readonly string[]
  readonly shortcut?: (platform: string) => string | null
  /** Selecting opens a second list in the same palette. */
  readonly nested?: PaletteNestedKind
  readonly disabled?: (ctx: PaletteActionContext) => boolean
  readonly run?: (ctx: PaletteActionContext) => void
}

const RECENT_MAX = 5

const registry: PaletteAction[] = []
const recentIds: string[] = []
let builtinsRegistered = false

export function registerPaletteAction(action: PaletteAction): void {
  const index = registry.findIndex((entry) => entry.id === action.id)
  if (index >= 0) {
    registry[index] = action
    return
  }
  registry.push(action)
}

export function listPaletteActions(): readonly PaletteAction[] {
  return registry
}

export function rememberPaletteAction(id: string): void {
  const next = [id, ...recentIds.filter((candidate) => candidate !== id)].slice(0, RECENT_MAX)
  recentIds.length = 0
  recentIds.push(...next)
}

export function recentPaletteActionIds(): readonly string[] {
  return recentIds
}

/** Test helper. */
export function resetPaletteActions(): void {
  registry.length = 0
  recentIds.length = 0
  builtinsRegistered = false
  registerBuiltinPaletteActions()
}

function focusAfter(paneId: string | null): void {
  if (!paneId) return
  const pane = findPane(getWorkspaceState().tree, paneId)
  if (!pane) return
  const focus = () => {
    if (typeof document === 'undefined') return
    focusPaneContent(pane.id, pane.kind)
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(focus)
    return
  }
  focus()
}

function closeFocused(): void {
  const state = getWorkspaceState()
  const pane = findPane(state.tree, state.focusedPaneId)
  if (!pane) return
  if (pane.kind === 'terminal' && pane.ref) {
    requestClosePane(pane.id)
    return
  }
  closeWorkspacePane(pane.id)
  focusAfter(getWorkspaceState().focusedPaneId)
}

function setTheme(theme: ThemePreference): void {
  appearanceStore.set({ ...appearanceStore.get(), theme })
}

function setMaterial(material: WindowMaterial): void {
  appearanceStore.set({ ...appearanceStore.get(), material })
}

export function registerBuiltinPaletteActions(): void {
  if (builtinsRegistered) return
  builtinsRegistered = true

  const labels = (platform: string) => paneShortcutLabels(platform)

  registerPaletteAction({
    id: 'workspace:new-tab',
    group: 'workspace',
    title: 'New tab',
    icon: 'plus',
    keywords: ['tab', 'pane', 'picker', 'new'],
    shortcut: (platform) => labels(platform).newTab,
    run: () => focusAfter(openNewTab()),
  })
  registerPaletteAction({
    id: 'workspace:next-tab',
    group: 'workspace',
    title: 'Next tab',
    icon: 'chevronRight',
    keywords: ['tab', 'switch', 'next'],
    shortcut: (platform) => labels(platform).nextTab,
    disabled: () => listTabGroups(getWorkspaceState().tree).length === 0,
    run: () => focusAfter(cycleTab(1)),
  })
  registerPaletteAction({
    id: 'workspace:previous-tab',
    group: 'workspace',
    title: 'Previous tab',
    icon: 'chevronLeft',
    keywords: ['tab', 'switch', 'previous'],
    shortcut: (platform) => labels(platform).previousTab,
    disabled: () => listTabGroups(getWorkspaceState().tree).length === 0,
    run: () => focusAfter(cycleTab(-1)),
  })
  registerPaletteAction({
    id: 'workspace:move-to-pane',
    group: 'workspace',
    title: 'Move tab to new pane',
    icon: 'panelRight',
    keywords: ['tab', 'detach', 'split', 'pane'],
    disabled: () => {
      const state = getWorkspaceState()
      return !findTabGroup(state.tree, state.focusedPaneId)
    },
    run: () => {
      const id = getWorkspaceState().focusedPaneId
      detachTab(id)
      focusAfter(id)
    },
  })
  registerPaletteAction({
    id: 'workspace:move-to-tabs',
    group: 'workspace',
    title: 'Move pane to tabs',
    icon: 'plus',
    keywords: ['tab', 'merge', 'pane'],
    disabled: () => {
      const state = getWorkspaceState()
      return Boolean(findTabGroup(state.tree, state.focusedPaneId))
    },
    run: () => {
      const id = getWorkspaceState().focusedPaneId
      mergePaneIntoTabs(id)
      focusAfter(id)
    },
  })
  registerPaletteAction({
    id: 'workspace:split-right',
    group: 'workspace',
    title: 'Split right',
    icon: 'panelRight',
    keywords: ['split', 'pane'],
    shortcut: (platform) => labels(platform).splitRight,
    run: () => focusAfter(splitFocusedPane('row')),
  })
  registerPaletteAction({
    id: 'workspace:split-down',
    group: 'workspace',
    title: 'Split down',
    icon: 'chevronDown',
    keywords: ['split', 'pane'],
    shortcut: (platform) => labels(platform).splitDown,
    run: () => focusAfter(splitFocusedPane('column')),
  })
  registerPaletteAction({
    id: 'workspace:focus-pane',
    group: 'workspace',
    title: 'Focus pane…',
    icon: 'eye',
    keywords: ['focus', 'pane', 'jump'],
    nested: 'focus-pane',
  })
  registerPaletteAction({
    id: 'workspace:move-pane',
    group: 'workspace',
    title: 'Move pane…',
    icon: 'grip',
    keywords: ['move', 'swap', 'pane'],
    nested: 'move-pane',
  })
  registerPaletteAction({
    id: 'workspace:maximize',
    group: 'workspace',
    title: 'Maximize pane',
    icon: 'maximize',
    keywords: ['maximize', 'restore', 'pane'],
    shortcut: (platform) => labels(platform).maximize,
    run: () => {
      toggleMaximizeFocused()
      focusAfter(getWorkspaceState().focusedPaneId)
    },
  })
  registerPaletteAction({
    id: 'workspace:pop-out',
    group: 'workspace',
    title: 'Pop out pane',
    icon: 'share',
    keywords: ['pop', 'out', 'window'],
    shortcut: (platform) => labels(platform).popOut,
    run: () => {
      const state = getWorkspaceState()
      const pane = findPane(state.tree, state.focusedPaneId)
      if (!pane) return
      const title =
        pane.kind === 'chat'
          ? 'Chat'
          : pane.kind === 'browser'
            ? (pane.ref ?? 'Browser')
            : (pane.ref ?? pane.kind)
      requestPopOut(pane.id, title)
    },
  })
  registerPaletteAction({
    id: 'workspace:dock-back',
    group: 'workspace',
    title: 'Dock back pane',
    icon: 'inbox',
    keywords: ['dock', 'pop', 'window'],
    shortcut: (platform) => labels(platform).popOut,
    disabled: () => getWorkspaceState().poppedOutPaneIds.length === 0,
    run: () => requestDockAllPoppedOut(),
  })
  registerPaletteAction({
    id: 'workspace:close',
    group: 'workspace',
    title: 'Close pane',
    icon: 'close',
    keywords: ['close', 'pane'],
    shortcut: (platform) => labels(platform).close,
    run: () => closeFocused(),
  })
  registerPaletteAction({
    id: 'workspace:reset-layout',
    group: 'workspace',
    title: 'Reset layout',
    icon: 'retry',
    keywords: ['reset', 'layout', 'default'],
    run: () => {
      resetLayout()
      focusAfter(getWorkspaceState().focusedPaneId)
    },
  })

  registerPaletteAction({
    id: 'open:new-topic',
    group: 'open',
    title: 'New topic',
    icon: 'compose',
    keywords: ['compose', 'message', 'topic', 'new chat'],
    shortcut: (platform) => (platform === 'darwin' ? '⌘⇧N' : 'Ctrl+Shift+N'),
    run: (ctx) => {
      const state = ctx.store.getState()
      const view = state.view
      const agentId = view?.kind === 'agent' ? view.agentId : (selectAgents(state)[0]?.id ?? null)
      if (agentId) ctx.store.dispatch({ type: 'new-topic', agentId })
    },
  })
  registerPaletteAction({
    id: 'open:new-terminal',
    group: 'open',
    title: 'New terminal',
    icon: 'terminal',
    keywords: ['shell', 'tmux'],
    run: () => {
      void openNewTerminal()
    },
  })
  registerPaletteAction({
    id: 'open:new-run',
    group: 'open',
    title: 'New run',
    icon: 'bolt',
    keywords: ['agent', 'claude', 'cursor'],
    run: () => {
      requestNewRun()
    },
  })
  registerPaletteAction({
    id: 'open:session',
    group: 'open',
    title: 'Open run in pane…',
    icon: 'terminal',
    keywords: ['terminal', 'run', 'open', 'focus'],
    nested: 'open-session',
  })
  registerPaletteAction({
    id: 'open:url',
    group: 'open',
    title: 'Open URL in pane…',
    icon: 'globe',
    keywords: ['browser', 'url', 'http', 'https', 'web'],
    nested: 'open-url',
  })

  registerPaletteAction({
    id: 'settings:general',
    group: 'settings',
    title: 'Settings',
    icon: 'settings',
    run: (ctx) => ctx.openSettings('general'),
  })
  registerPaletteAction({
    id: 'settings:connection',
    group: 'settings',
    title: 'Maru Server connection',
    icon: 'globe',
    run: (ctx) => ctx.openSettings('connection'),
  })
  registerPaletteAction({
    id: 'settings:account',
    group: 'settings',
    title: 'Account settings',
    icon: 'bolt',
    keywords: ['models', 'provider', 'api key', 'oauth', 'subscription', 'tools', 'skills'],
    run: (ctx) => ctx.openSettings('account'),
  })
  registerPaletteAction({
    id: 'settings:memory',
    group: 'settings',
    title: 'Memory',
    icon: 'file',
    keywords: ['profile', 'facts', 'episodic', 'artifacts', 'history'],
    run: (ctx) => ctx.openSettings('memory'),
  })
  registerPaletteAction({
    id: 'settings:briefings',
    group: 'settings',
    title: 'Briefing schedules',
    icon: 'clock',
    run: (ctx) => ctx.openSettings('briefings'),
  })
  registerPaletteAction({
    id: 'settings:workspaces',
    group: 'settings',
    title: 'Workspaces settings',
    icon: 'terminal',
    run: (ctx) => ctx.openSettings('workspaces'),
  })
  registerPaletteAction({
    id: 'settings:setup',
    group: 'settings',
    title: 'Setup check',
    icon: 'shield',
    keywords: ['tmux', 'tools', 'deps', 'libfuse', 'install'],
    run: (ctx) => ctx.openSettings('setup'),
  })
  registerPaletteAction({
    id: 'settings:usage',
    group: 'settings',
    title: 'Usage',
    icon: 'usage',
    run: (ctx) => ctx.openSettings('usage'),
  })
  registerPaletteAction({
    id: 'settings:theme-system',
    group: 'settings',
    title: 'Theme: System',
    icon: 'settings',
    keywords: ['appearance', 'theme'],
    run: () => setTheme('system'),
  })
  registerPaletteAction({
    id: 'settings:theme-light',
    group: 'settings',
    title: 'Theme: Light',
    icon: 'settings',
    keywords: ['appearance', 'theme'],
    run: () => setTheme('light'),
  })
  registerPaletteAction({
    id: 'settings:theme-dark',
    group: 'settings',
    title: 'Theme: Dark',
    icon: 'settings',
    keywords: ['appearance', 'theme'],
    run: () => setTheme('dark'),
  })
  registerPaletteAction({
    id: 'settings:material-solid',
    group: 'settings',
    title: 'Transparency: Solid',
    icon: 'settings',
    keywords: ['appearance', 'transparency', 'opaque'],
    run: () => setMaterial('solid'),
  })
  registerPaletteAction({
    id: 'settings:material-transparent',
    group: 'settings',
    title: 'Transparency: Transparent',
    icon: 'settings',
    keywords: ['appearance', 'transparency', 'glass'],
    run: () => setMaterial('transparent'),
  })
  registerPaletteAction({
    id: 'settings:clear-browsing-history',
    group: 'settings',
    title: 'Clear browsing history',
    icon: 'close',
    keywords: ['browser', 'history', 'clear'],
    disabled: (ctx) => !ctx.browserHistoryClear,
    run: (ctx) => {
      void ctx.browserHistoryClear?.()
    },
  })
}

export function focusPaneById(paneId: string): void {
  focusPane(paneId)
  focusAfter(paneId)
}

export function movePaneByDirection(direction: 'left' | 'right' | 'up' | 'down'): void {
  focusAfter(moveFocusedPane(direction))
}

export function focusNeighborByDirection(direction: 'left' | 'right' | 'up' | 'down'): void {
  focusAfter(focusNeighborPane(direction))
}

export function openUrlFromPalette(raw: string): void {
  openUrlInPane(raw)
  focusAfter(getWorkspaceState().focusedPaneId)
}

registerBuiltinPaletteActions()
