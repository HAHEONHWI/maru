import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Agent, Session } from '../../shared/assistant'
import { agentAppearanceStore, useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import {
  AGENT_SHORTCUT_COUNT,
  shortcutLabel,
  useAssistant,
  useAssistantState,
  usePortalContainer,
} from './context'
import { Icon, type IconName } from './icons'
import { selectAgents, selectAgentSessions, type AssistantState } from './store'
import type { SettingsSection } from './Sidebar'

const MAX_SESSIONS_IDLE = 5
const MAX_SESSIONS_MATCHED = 8

type PaletteItem =
  | { kind: 'agent'; id: string; agent: Agent; preview: string; shortcut: string | null }
  | { kind: 'session'; id: string; session: Session; agent: Agent | undefined }
  | { kind: 'action'; id: string; title: string; icon: IconName; action: Action }

type Action = { type: 'settings'; section: SettingsSection } | { type: 'new-chat' }

type Section = { label: string; items: PaletteItem[] }

const ACTIONS: { title: string; icon: IconName; action: Action }[] = [
  { title: 'New chat', icon: 'compose', action: { type: 'new-chat' } },
  { title: 'Settings', icon: 'settings', action: { type: 'settings', section: 'general' } },
  {
    title: 'Gateway connection',
    icon: 'globe',
    action: { type: 'settings', section: 'connection' },
  },
  {
    title: 'Briefing schedules',
    icon: 'clock',
    action: { type: 'settings', section: 'briefings' },
  },
  {
    title: 'Workspaces settings',
    icon: 'terminal',
    action: { type: 'settings', section: 'workspaces' },
  },
  { title: 'Usage', icon: 'usage', action: { type: 'settings', section: 'usage' } },
]

function matches(query: string, ...fields: string[]): boolean {
  return !query || fields.some((field) => field.toLowerCase().includes(query))
}

function buildSections(state: AssistantState, rawQuery: string, platform: string): Section[] {
  const query = rawQuery.trim().toLowerCase()
  const agents = selectAgents(state)
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const agentItems: PaletteItem[] = agents
    .map((agent, index) => ({
      kind: 'agent' as const,
      id: `agent:${agent.id}`,
      agent,
      preview: selectAgentSessions(state, agent.id)[0]?.preview ?? '',
      shortcut: index < AGENT_SHORTCUT_COUNT ? shortcutLabel(platform, String(index + 1)) : null,
    }))
    .filter((item) => {
      const name = agentAppearanceStore.resolve(item.agent.id, item.agent.name).displayName
      return matches(query, name, item.agent.name, item.preview)
    })
  const sessionItems: PaletteItem[] = [...state.index.sessions]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((session) => {
      const agent = byId.get(session.agentId)
      const name = agent
        ? agentAppearanceStore.resolve(agent.id, agent.name).displayName
        : session.agentId
      return matches(query, session.title, session.preview, name)
    })
    .slice(0, query ? MAX_SESSIONS_MATCHED : MAX_SESSIONS_IDLE)
    .map((session) => ({
      kind: 'session' as const,
      id: `session:${session.key}`,
      session,
      agent: byId.get(session.agentId),
    }))
  const actionItems: PaletteItem[] = ACTIONS.filter((action) => matches(query, action.title)).map(
    (action) => ({ kind: 'action' as const, id: `action:${action.title}`, ...action }),
  )
  return [
    { label: 'Agents', items: agentItems },
    { label: 'Chats', items: sessionItems },
    { label: 'Settings', items: actionItems },
  ].filter((section) => section.items.length > 0)
}

function AgentPaletteTitle({ agent }: { agent: Agent }) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  return <>{appearance.displayName}</>
}

function Row({ item }: { item: PaletteItem }) {
  switch (item.kind) {
    case 'agent':
      return (
        <>
          <AgentAvatar id={item.agent.id} name={item.agent.name} size="md" />
          <span className="palette-row-text">
            <span className="palette-row-title">
              <AgentPaletteTitle agent={item.agent} />
            </span>
            {item.preview && <span className="palette-row-detail">{item.preview}</span>}
          </span>
          {item.shortcut && <kbd className="kbd">{item.shortcut}</kbd>}
        </>
      )
    case 'session':
      return (
        <>
          <AgentAvatar
            id={item.session.agentId}
            name={item.agent?.name ?? item.session.agentId}
            size="md"
          />
          <span className="palette-row-text">
            <span className="palette-row-title">{item.session.title}</span>
            <span className="palette-row-detail">{item.session.preview}</span>
          </span>
          <span className="palette-row-hint">
            {item.agent ? <AgentPaletteTitle agent={item.agent} /> : null}
          </span>
        </>
      )
    case 'action':
      return (
        <>
          <span className="palette-row-icon">
            <Icon name={item.icon} size={18} />
          </span>
          <span className="palette-row-text">
            <span className="palette-row-title">{item.title}</span>
          </span>
        </>
      )
  }
}

type Props = {
  onClose(): void
  onNewChat(): void
  onOpenSettings(section: SettingsSection): void
}

export function CommandPalette({ onClose, onNewChat, onOpenSettings }: Props) {
  const { store, platform } = useAssistant()
  const container = usePortalContainer()
  const state = useAssistantState()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const sections = useMemo(() => buildSections(state, query, platform), [state, query, platform])
  const items = sections.flatMap((section) => section.items)
  const activeItem = items[Math.min(active, items.length - 1)]

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [activeItem?.id])

  const run = (item: PaletteItem) => {
    onClose()
    switch (item.kind) {
      case 'agent':
        return store.dispatch({ type: 'select-agent', agentId: item.agent.id })
      case 'session':
        return store.dispatch({ type: 'select-session', sessionKey: item.session.key })
      case 'action':
        return item.action.type === 'settings' ? onOpenSettings(item.action.section) : onNewChat()
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!items.length) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(
        (current) => (Math.min(current, items.length - 1) + step + items.length) % items.length,
      )
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (activeItem) run(activeItem)
    }
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="top">
          <Dialog.Content className="palette" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Command palette</Dialog.Title>
            <div className="palette-search">
              <Icon name="search" size={18} />
              <input
                className="palette-input"
                role="combobox"
                aria-expanded="true"
                aria-controls="palette-list"
                aria-activedescendant={activeItem ? `palette-${activeItem.id}` : undefined}
                aria-label="Search agents, chats, settings"
                placeholder="Search agents, chats, settings…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
              />
              <kbd className="kbd">Esc</kbd>
            </div>
            <div className="palette-list" id="palette-list" role="listbox" ref={list}>
              {sections.length === 0 && <p className="palette-empty">No results for “{query}”.</p>}
              {sections.map((section) => (
                <div key={section.label} role="group" aria-label={section.label}>
                  <div className="palette-section" aria-hidden="true">
                    {section.label}
                  </div>
                  {section.items.map((item) => (
                    // Keys go to the combobox input, which points at the active option with
                    // aria-activedescendant; options take pointer input only.
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                    <div
                      key={item.id}
                      id={`palette-${item.id}`}
                      role="option"
                      aria-selected={item.id === activeItem?.id}
                      className="palette-row"
                      onPointerMove={() => setActive(items.indexOf(item))}
                      onClick={() => run(item)}
                    >
                      <Row item={item} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
