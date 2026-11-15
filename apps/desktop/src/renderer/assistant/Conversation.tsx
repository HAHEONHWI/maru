import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react'
import type { Agent, ConnectionState, Session } from '../../shared/assistant'
import { Avatar } from './Avatar'
import { Composer, type ComposerHandle } from './Composer'
import { useAssistant, useAssistantState, useNow } from './context'
import { formatAge } from './format'
import { Icon } from './icons'
import {
  isSessionUnread,
  openSessionKey,
  selectActiveRun,
  selectAgentSessions,
  selectBriefingSessions,
  selectCurrentAgent,
  selectTimeline,
  selectTranscript,
  type AssistantState,
} from './store'
import { Thread } from './Thread'
import { useDismiss } from './useDismiss'

function connectionText(connection: ConnectionState): string | null {
  switch (connection.kind) {
    case 'connected':
      return null
    case 'connecting':
      return 'Connecting to the Gateway…'
    case 'reconnecting':
      return connection.retryInMs === null
        ? 'Connection lost. Reconnecting…'
        : `Connection lost. Reconnecting in ${Math.ceil(connection.retryInMs / 1000)}s…`
    case 'pairing-required':
      return connection.requestId
        ? `Pairing required. Approve request ${connection.requestId} on the Gateway host.`
        : 'Pairing required. Approve this device on the Gateway host.'
    case 'unavailable':
      return `Gateway unavailable: ${connection.reason}`
  }
}

function ConnectionBanner({ connection }: { connection: ConnectionState }) {
  const text = connectionText(connection)
  if (!text) return null
  return (
    <div className="connection-banner" role="status" data-kind={connection.kind}>
      <span className="connection-dot" aria-hidden="true" />
      {text}
    </div>
  )
}

type SwitcherEntry = {
  key: string
  title: string
  detail: string
  current: boolean
  unread: boolean
}

function ContextSwitcher({
  state,
  agent,
  now,
}: {
  state: AssistantState
  agent: Agent | null
  now: number
}) {
  const { store } = useAssistant()
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(container, open, close)
  const view = state.view
  if (!view) return null

  const briefings = view.kind === 'briefings'
  const openKey = openSessionKey(state)
  const sessions: Session[] = briefings
    ? selectBriefingSessions(state)
    : selectAgentSessions(state, view.agentId)
  const entries: SwitcherEntry[] = sessions.map((session) => ({
    key: session.key,
    title: session.title,
    detail: formatAge(session.updatedAt, now),
    current: session.key === openKey,
    unread: isSessionUnread(state, session),
  }))
  const choose = (action: () => void) => {
    setOpen(false)
    action()
  }

  return (
    <div className="context-switcher" ref={container}>
      <button
        type="button"
        className="context-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${briefings ? 'Briefings' : (agent?.name ?? 'Agent')} chats`}
        onClick={() => setOpen((value) => !value)}
      >
        {briefings ? (
          <span className="context-chip-icon">
            <Icon name="inbox" size={14} />
          </span>
        ) : (
          agent && <Avatar id={agent.id} name={agent.name} emoji={agent.emoji} size="xs" />
        )}
        <span className="context-chip-name">{briefings ? 'Briefings' : agent?.name}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div className="menu" role="menu" data-placement="below">
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() =>
              choose(() =>
                store.dispatch(
                  view.kind === 'briefings'
                    ? { type: 'select-briefings' }
                    : { type: 'new-chat', agentId: view.agentId },
                ),
              )
            }
          >
            <Icon name={briefings ? 'inbox' : 'compose'} />
            {briefings ? 'All briefings' : 'New chat'}
          </button>
          {entries.length > 0 && <div className="menu-separator" role="separator" />}
          <div className="menu-scroll">
            {entries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="menuitem"
                className="menu-item"
                aria-current={entry.current ? 'true' : undefined}
                onClick={() =>
                  choose(() => store.dispatch({ type: 'select-session', sessionKey: entry.key }))
                }
              >
                <span className="menu-item-title">{entry.title}</span>
                {entry.unread && <span className="unread-dot" aria-label="Unread" />}
                <span className="menu-item-detail">{entry.detail}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function BriefingInbox({ state, now }: { state: AssistantState; now: number }) {
  const { store } = useAssistant()
  const sessions = selectBriefingSessions(state)
  const agents = new Map(state.index.agents.map((agent) => [agent.id, agent]))
  return (
    <div className="page-scroll">
      <div className="inbox">
        <header className="inbox-header">
          <h1 className="page-title">Briefings</h1>
          <p className="page-subtitle">Scheduled briefings and alerts from your agents.</p>
        </header>
        {sessions.length === 0 ? (
          <p className="empty-note">No briefings yet.</p>
        ) : (
          <ul className="inbox-list">
            {sessions.map((session) => {
              const agent = agents.get(session.agentId)
              const unread = isSessionUnread(state, session)
              return (
                <li key={session.key}>
                  <button
                    type="button"
                    className="inbox-card"
                    data-unread={unread || undefined}
                    onClick={() =>
                      store.dispatch({ type: 'select-session', sessionKey: session.key })
                    }
                  >
                    <Avatar
                      id={session.agentId}
                      name={agent?.name ?? session.agentId}
                      emoji={agent?.emoji ?? null}
                      size="md"
                    />
                    <span className="inbox-card-text">
                      <span className="inbox-card-head">
                        <span className="inbox-card-title">{session.title}</span>
                        {unread && <span className="unread-dot" aria-label="Unread" />}
                        <span className="inbox-card-age">{formatAge(session.updatedAt, now)}</span>
                      </span>
                      <span className="inbox-card-preview">{session.preview}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function NewChat({ agent }: { agent: Agent | null }) {
  return (
    <div className="new-chat">
      {agent && <Avatar id={agent.id} name={agent.name} emoji={agent.emoji} size="xl" />}
      <h1 className="page-title">{agent ? agent.name : 'New chat'}</h1>
      <p className="page-subtitle">Start a new conversation. Drop files anywhere to attach them.</p>
    </div>
  )
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

export function Conversation({
  railOpen,
  onToggleRail,
}: {
  railOpen: boolean
  onToggleRail(): void
}) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const composer = useRef<ComposerHandle>(null)
  const [dragging, setDragging] = useState(false)
  const view = state.view
  const agent = selectCurrentAgent(state)
  const transcript = selectTranscript(state)
  const items = useMemo(() => selectTimeline(state, now), [state, now])
  const openKey = openSessionKey(state)
  const running = selectActiveRun(state, openKey) !== null
  const inbox = view?.kind === 'briefings' && view.session === null
  const showComposer = view !== null && !inbox

  const conversationId =
    view?.session?.kind === 'existing'
      ? view.session.key
      : `new:${view?.kind === 'agent' ? view.agentId : ''}`

  let body
  if (!view) {
    body = (
      <div className="center-note">
        {state.index.connection.kind === 'connected'
          ? 'No agents are configured on the Gateway.'
          : 'Agents appear here once the Gateway connects.'}
      </div>
    )
  } else if (inbox) {
    body = <BriefingInbox state={state} now={now} />
  } else if (!view.session || (transcript?.status === 'ready' && items.length === 0)) {
    body = <NewChat agent={agent} />
  } else if (transcript?.status === 'ready') {
    body = <Thread key={view.session.key} items={items} />
  } else if (transcript?.status === 'failed') {
    body = <div className="center-note">Couldn’t load this chat. {transcript.error}</div>
  } else {
    body = <div className="center-note">Loading…</div>
  }

  const dropHandlers = showComposer
    ? {
        onDragOver: (event: DragEvent) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          setDragging(true)
        },
        onDragLeave: (event: DragEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        },
        onDrop: (event: DragEvent) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          setDragging(false)
          composer.current?.addFiles(Array.from(event.dataTransfer.files))
        },
      }
    : {}

  return (
    <main className="conversation" data-dragging={dragging || undefined} {...dropHandlers}>
      <header className="conversation-top">
        <ContextSwitcher state={state} agent={agent} now={now} />
        <div className="conversation-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Share (coming soon)"
            title="Share (coming soon)"
            disabled
          >
            <Icon name="share" size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={railOpen ? 'Hide activity' : 'Show activity'}
            title={railOpen ? 'Hide activity' : 'Show activity'}
            aria-pressed={railOpen}
            onClick={onToggleRail}
          >
            <Icon name="panelRight" size={18} />
          </button>
        </div>
      </header>
      <ConnectionBanner connection={state.index.connection} />
      {body}
      {showComposer && (
        <div className="composer-dock">
          <Composer
            key={conversationId}
            ref={composer}
            agentName={agent?.name ?? 'agent'}
            running={running}
            disabled={state.index.connection.kind !== 'connected'}
            onSend={(text, files) => void store.send(text, files)}
            onAbort={() => void store.abort()}
          />
        </div>
      )}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <Icon name="paperclip" size={22} />
          Drop files to attach
        </div>
      )}
    </main>
  )
}
