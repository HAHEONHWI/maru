import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMemo, useRef, useState, type DragEvent } from 'react'
import type { Agent, ConnectionState, Message, Session } from '../../shared/assistant'
import { Avatar } from './Avatar'
import { Composer, type ComposerHandle, type ComposerIntent } from './Composer'
import { PAIRING_TITLE, statusSummary } from './connection'
import { ProblemDetail } from './ProblemDetail'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { formatAge } from './format'
import { Icon } from './icons'
import type { MessageActions } from './thread-context'
import { excerpt, messageTargets, replyRef } from './messages'
import {
  isSessionUnread,
  openSessionKey,
  selectActiveRun,
  selectAgentSessions,
  selectBriefingSessions,
  selectCurrentAgent,
  selectRunningSubagentCount,
  selectTimeline,
  selectTranscript,
  type AssistantState,
  type ComposeIntent,
  type SendOptions,
} from './store'
import { Thread } from './Thread'
import { PairingHint } from './Pairing'
import { IconButton } from './ui'
import { subagentCountLabel } from './work'

function ConnectionBanner({
  connection,
  onOpenConnection,
}: {
  connection: ConnectionState
  onOpenConnection(): void
}) {
  if (connection.kind === 'connected') return null
  const summary = statusSummary(connection)
  return (
    <div className="connection-banner" role="status" data-kind={connection.kind}>
      <span className="connection-dot" aria-hidden="true" />
      <span>
        {summary.text}
        {summary.action && <span className="connection-action"> {summary.action}</span>}
      </span>
      {summary.tone !== 'pending' || summary.detail ? (
        <button type="button" className="link-button" onClick={onOpenConnection}>
          Connection settings
        </button>
      ) : null}
    </div>
  )
}

function ConnectEmptyState({
  connection,
  onOpenConnection,
}: {
  connection: ConnectionState
  onOpenConnection(): void
}) {
  const pairing = connection.kind === 'pairing-required' ? connection : null
  const problem =
    connection.kind === 'reconnecting' || connection.kind === 'unavailable'
      ? statusSummary(connection)
      : null
  return (
    <div className="new-chat">
      <Icon name="globe" size={28} />
      {pairing ? (
        <>
          <h2 className="page-title">{PAIRING_TITLE}</h2>
          <PairingHint pairing={pairing} />
        </>
      ) : problem ? (
        <>
          <h2 className="page-title">{problem.text}</h2>
          <ProblemDetail summary={problem} />
        </>
      ) : (
        <>
          <h2 className="page-title">Connect to your Gateway</h2>
          <p className="page-subtitle">
            Agents appear here once Maru reaches your OpenClaw Gateway. Set its URL and token in
            Connection settings.
          </p>
        </>
      )}
      <button
        type="button"
        className="text-button"
        data-variant={pairing ? undefined : 'primary'}
        onClick={onOpenConnection}
      >
        Open Connection settings
      </button>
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
  const container = usePortalContainer()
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

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="context-chip"
        aria-label={`${briefings ? 'Briefings' : (agent?.name ?? 'Agent')} chats`}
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
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="center" sideOffset={6}>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() =>
              store.dispatch(
                view.kind === 'briefings'
                  ? { type: 'select-briefings' }
                  : { type: 'new-chat', agentId: view.agentId },
              )
            }
          >
            <Icon name={briefings ? 'inbox' : 'compose'} />
            {briefings ? 'All briefings' : 'New chat'}
          </DropdownMenu.Item>
          {entries.length > 0 && <DropdownMenu.Separator className="menu-separator" />}
          <div className="menu-scroll">
            {entries.map((entry) => (
              <DropdownMenu.Item
                key={entry.key}
                className="menu-item"
                aria-current={entry.current ? 'true' : undefined}
                onSelect={() => store.dispatch({ type: 'select-session', sessionKey: entry.key })}
              >
                <span className="menu-item-title">{entry.title}</span>
                {entry.unread && <span className="unread-dot" aria-label="Unread" />}
                <span className="menu-item-detail">{entry.detail}</span>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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

function composerIntent(intent: ComposeIntent | null): ComposerIntent | null {
  if (!intent) return null
  if (intent.kind === 'edit') {
    return { kind: 'edit', id: intent.message.id, text: intent.message.text }
  }
  return {
    kind: 'reply',
    id: intent.reply.id,
    sender: intent.reply.sender ?? 'message',
    excerpt: excerpt(intent.reply.text, 90),
  }
}

function sendOptions(intent: ComposeIntent | null): SendOptions {
  if (intent?.kind === 'reply') return { replyTo: intent.reply }
  if (intent?.kind === 'edit') {
    return {
      replaceId: intent.message.id,
      attachments: intent.message.attachments,
      ...(intent.message.replyTo ? { replyTo: intent.message.replyTo } : {}),
    }
  }
  return {}
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

function SubagentChip({ count }: { count: number }) {
  const { store } = useAssistant()
  return (
    <button
      type="button"
      className="subagent-chip"
      onClick={() => store.dispatch({ type: 'select-subagent', sessionKey: null })}
    >
      <Icon name="subagents" size={14} />
      {subagentCountLabel(count)}
    </button>
  )
}

export function Conversation({ onOpenConnection }: { onOpenConnection(): void }) {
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
  const runningSubagents = selectRunningSubagentCount(state, openKey)
  const railOpen = state.rail.open
  const inbox = view?.kind === 'briefings' && view.session === null
  const showComposer = view !== null && !inbox
  const connected = state.index.connection.kind === 'connected'
  const compose = state.compose?.sessionKey === openKey ? state.compose : null
  const messages = transcript?.status === 'ready' ? transcript.messages : null
  const sessionReactions = openKey ? state.reactions[openKey] : undefined
  const targets = useMemo(
    () => messageTargets(messages ?? [], running || !connected),
    [messages, running, connected],
  )

  const actions = useMemo<MessageActions | null>(() => {
    if (!openKey) return null
    const senderName = (message: Message) =>
      message.role === 'user' ? 'You' : (agent?.name ?? 'Assistant')
    const startEdit = (message: Message) => {
      store.dispatch({ type: 'compose', intent: { kind: 'edit', sessionKey: openKey, message } })
    }
    return {
      senderName,
      targets,
      reactions: sessionReactions ?? {},
      reply(message) {
        const reply = replyRef(message, senderName(message))
        store.dispatch({ type: 'compose', intent: { kind: 'reply', sessionKey: openKey, reply } })
        composer.current?.focus()
      },
      edit: startEdit,
      regenerate: (message) => void store.regenerate(message.id),
      react: (message, emoji) => void store.react(message.id, emoji),
    }
  }, [openKey, agent?.name, targets, sessionReactions, store])

  const editLast = () => {
    const message = messages?.find((candidate) => candidate.id === targets.editable)
    if (message && actions) actions.edit(message)
  }

  const conversationId =
    view?.session?.kind === 'existing'
      ? view.session.key
      : `new:${view?.kind === 'agent' ? view.agentId : ''}`

  let body
  if (
    !view &&
    state.index.connection.kind !== 'connected' &&
    state.index.connection.kind !== 'connecting'
  ) {
    body = (
      <ConnectEmptyState connection={state.index.connection} onOpenConnection={onOpenConnection} />
    )
  } else if (!view) {
    body = (
      <div className="center-note">
        {state.index.connection.kind === 'connected'
          ? 'No agents are configured on the Gateway.'
          : 'Connecting to the Gateway…'}
      </div>
    )
  } else if (inbox) {
    body = <BriefingInbox state={state} now={now} />
  } else if (!view.session || (transcript?.status === 'ready' && items.length === 0)) {
    body = <NewChat agent={agent} />
  } else if (transcript?.status === 'ready') {
    body = <Thread key={view.session.key} items={items} label="Conversation" actions={actions} />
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
          <IconButton label="Share (coming soon)" icon="share" disabled />
          <IconButton
            label={railOpen ? 'Hide activity' : 'Show activity'}
            icon="panelRight"
            aria-pressed={railOpen}
            onClick={() => store.dispatch({ type: 'rail-open', open: !railOpen })}
          />
        </div>
      </header>
      <ConnectionBanner connection={state.index.connection} onOpenConnection={onOpenConnection} />
      {body}
      {showComposer && (
        <div className="composer-dock">
          {runningSubagents > 0 && <SubagentChip count={runningSubagents} />}
          <Composer
            key={conversationId}
            ref={composer}
            placeholder={`Message ${agent?.name ?? 'agent'}`}
            running={running}
            disabled={!connected}
            onSend={(text, files) => void store.send(text, files, undefined, sendOptions(compose))}
            onAbort={() => void store.abort()}
            intent={composerIntent(compose)}
            onCancelIntent={() => store.dispatch({ type: 'compose', intent: null })}
            onEditLast={targets.editable ? editLast : undefined}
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
