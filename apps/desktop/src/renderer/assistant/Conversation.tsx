import { useEffect, useMemo, useRef, useState, type ComponentProps, type DragEvent } from 'react'
import type { Agent, ConnectionState, Message } from '../../shared/assistant'
import type { SessionSettings } from '../../shared/session-settings'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { ModelControls, PermissionControl } from './ChatControls'
import { Composer, type ComposerHandle, type ComposerIntent } from './Composer'
import { useChatControls } from './useChatControls'
import { PAIRING_TITLE, scopeUpgradeSummary, statusSummary } from './connection'
import { ProblemDetail } from './ProblemDetail'
import { useAssistant, useAssistantState, useNow } from './context'
import { formatAge } from './format'
import { Icon } from './icons'
import { MessageQueue } from './MessageQueue'
import { messageQueueStore } from './messageQueueModel'
import type { MessageActions } from './thread-context'
import { excerpt, messageTargets, replyRef } from './messages'
import {
  isSessionUnread,
  openSessionKey,
  selectActiveRun,
  selectBriefingSessions,
  selectCurrentAgent,
  selectRunningSubagentCount,
  selectBriefingFeed,
  selectTimeline,
  selectTranscript,
  type AssistantState,
  type ComposeIntent,
  type SendOptions,
} from './store'
import { Thread } from './Thread'
import { PairingHint } from './Pairing'
import { subagentCountLabel } from './work'

function ConnectionBanner({
  connection,
  onOpenConnection,
  onRequestScopeUpgrade,
}: {
  connection: ConnectionState
  onOpenConnection(): void
  onRequestScopeUpgrade(): void
}) {
  if (connection.kind === 'connected') {
    const upgrade = scopeUpgradeSummary(connection)
    if (!upgrade) return null
    return (
      <div className="connection-banner" role="status" data-kind="scope-upgrade">
        <span className="connection-dot" aria-hidden="true" />
        <span>{upgrade.text}</span>
        <button type="button" className="link-button" onClick={onRequestScopeUpgrade}>
          Retry approval
        </button>
      </div>
    )
  }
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
                    <AgentAvatar
                      id={session.agentId}
                      name={agent?.name ?? session.agentId}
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

type ChatComposerProps = Omit<
  ComponentProps<typeof Composer>,
  'placeholder' | 'leading' | 'trailing' | 'notice' | 'onSend'
> & {
  agent: Agent | null
  sessionKey: string | null
  connection: ConnectionState
  onSend(text: string, files: File[], newSession: SessionSettings): void
}

/** The conversation's composer with this chat's model, effort, and permission controls. */
function ChatComposer({ agent, sessionKey, connection, onSend, ...props }: ChatComposerProps) {
  const controls = useChatControls(agent?.id ?? null, sessionKey, connection)
  const name = agent?.name ?? 'agent'
  return (
    <Composer
      {...props}
      placeholder={`Message ${name}`}
      leading={agent && <PermissionControl model={controls} agentName={name} />}
      trailing={agent && <ModelControls model={controls} />}
      notice={controls.error}
      onSend={(text, files) => onSend(text, files, controls.settings)}
    />
  )
}

function NewChat({ agent }: { agent: Agent | null }) {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  return (
    <div className="new-chat">
      {agent && <AgentAvatar id={agent.id} name={agent.name} size="xl" />}
      <h1 className="page-title">{agent ? appearance.displayName : 'New chat'}</h1>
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
      onClick={() => {
        store.dispatch({ type: 'rail-open', open: true })
        store.dispatch({ type: 'rail-tab', tab: 'activity' })
      }}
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
  const agentName = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '').displayName
  const transcript = selectTranscript(state)
  const briefingSession = view?.kind === 'briefings' && view.session !== null
  const items = useMemo(
    () => (briefingSession ? selectBriefingFeed(state, now) : selectTimeline(state, now)),
    [state, now, briefingSession],
  )
  const openKey = openSessionKey(state)
  const running = selectActiveRun(state, openKey) !== null
  const runningSubagents = selectRunningSubagentCount(state, openKey)
  const inbox = view?.kind === 'briefings' && view.session === null
  const showComposer = view !== null && !inbox
  const connected = state.index.connection.kind === 'connected'
  const compose = state.compose?.sessionKey === openKey ? state.compose : null
  const messages = transcript?.status === 'ready' ? transcript.messages : null
  const sessionReactions = openKey ? state.reactions[openKey] : undefined
  const wasRunning = useRef(running)
  const suppressAutoDispatch = useRef(new Set<string>())
  const targets = useMemo(
    () => messageTargets(messages ?? [], running || !connected),
    [messages, running, connected],
  )

  useEffect(() => {
    const sessionKey = openKey
    const finished = wasRunning.current && !running
    wasRunning.current = running
    if (!sessionKey || !finished) return
    if (suppressAutoDispatch.current.has(sessionKey)) return
    const next = messageQueueStore.takeNext(sessionKey)
    if (next) void store.send(next.text, next.files, sessionKey)
  }, [openKey, running, store])

  const actions = useMemo<MessageActions | null>(() => {
    if (!openKey) return null
    const senderName = (message: Message) =>
      message.role === 'user' ? 'You' : agentName || 'Assistant'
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
  }, [openKey, agentName, targets, sessionReactions, store])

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
    body = (
      <Thread
        key={view.session.key}
        items={items}
        label={briefingSession ? 'Briefings' : 'Conversation'}
        actions={actions}
      />
    )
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
      <ConnectionBanner
        connection={state.index.connection}
        onOpenConnection={onOpenConnection}
        onRequestScopeUpgrade={() => {
          void store.requestScopeUpgrade()
        }}
      />
      {body}
      {showComposer && (
        <div className="composer-dock">
          {runningSubagents > 0 && <SubagentChip count={runningSubagents} />}
          {openKey && (
            <MessageQueue
              sessionKey={openKey}
              onSendNow={(id) => {
                const item = messageQueueStore.takeById(openKey, id)
                if (!item) return
                suppressAutoDispatch.current.add(openKey)
                void store
                  .send(item.text, item.files, openKey, { queueMode: 'interrupt' })
                  .finally(() => {
                    suppressAutoDispatch.current.delete(openKey)
                  })
              }}
            />
          )}
          {briefingSession ? (
            <Composer
              key={conversationId}
              ref={composer}
              placeholder="Ask a follow-up about this briefing"
              running={running}
              disabled={!connected}
              onSend={(text, files) => {
                if (running && openKey) {
                  messageQueueStore.enqueue(openKey, text, files)
                  return
                }
                void store.send(text, files, undefined, sendOptions(compose))
              }}
              onAbort={() => void store.abort()}
              intent={composerIntent(compose)}
              onCancelIntent={() => store.dispatch({ type: 'compose', intent: null })}
              onEditLast={targets.editable ? editLast : undefined}
            />
          ) : (
            <ChatComposer
              key={conversationId}
              ref={composer}
              agent={agent}
              sessionKey={view.session?.kind === 'existing' ? view.session.key : null}
              connection={state.index.connection}
              running={running}
              disabled={!connected}
              onSend={(text, files, newSession) => {
                if (running && openKey) {
                  messageQueueStore.enqueue(openKey, text, files)
                  return
                }
                void store.send(text, files, undefined, { ...sendOptions(compose), newSession })
              }}
              onAbort={() => void store.abort()}
              intent={composerIntent(compose)}
              onCancelIntent={() => store.dispatch({ type: 'compose', intent: null })}
              onEditLast={targets.editable ? editLast : undefined}
            />
          )}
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
