import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type DragEvent,
} from 'react'
import { resolveAgentAppearance } from '../../shared/agent-appearance'
import {
  userBubbleName,
  type Agent,
  type ConnectionState,
  type Message,
} from '../../shared/assistant'
import { stripGroupPreamble, type GroupMemberName } from '../../shared/groupRouting'
import type { MaruServerStatus } from '../../shared/connection'
import type { SessionSettings } from '../../shared/session-settings'
import { agentAppearanceStore, useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { ModelControls, PermissionControl } from './ChatControls'
import { Composer, type ComposerHandle, type ComposerIntent } from './Composer'
import { useChatControls } from './useChatControls'
import {
  botConnection,
  PAIRING_TITLE,
  scopeUpgradeSummary,
  serverOfflineSummary,
  statusSummary,
  type BotConnection,
} from './connection'
import { ProblemDetail } from './ProblemDetail'
import { useAssistant, useAssistantState, useNow } from './context'
import { loadBotGroups, subscribeBotGroups } from './groups'
import { isServerTeam } from '../../shared/teams'
import { Icon } from './icons'
import { BotComputerPreview, BotComputerTakeover } from './BotComputer'
import {
  botComputerSlot,
  botComputerStore,
  focusedWorkerId,
  resolveBotComputer,
  useBotComputerStore,
} from './botComputerModel'
import { WorkerPane } from './WorkerPane'
import { WorkerDock } from './WorkerRows'
import {
  chatWorkers,
  placeWorkerStarts,
  settleWorker,
  workerDock,
  workerEndKey,
} from './workerView'
import { useRuns } from '../runs/useRuns'
import { MessageQueue } from './MessageQueue'
import { messageQueueStore } from './messageQueueModel'
import { EMPTY_MENTION_MEMBERS, type MessageActions } from './thread-context'
import { messageTargets, replyQuote, replyRef } from './messages'
import {
  openSessionKey,
  selectActiveRun,
  selectCurrentAgent,
  selectRunningSubagentCount,
  selectTimeline,
  selectTranscript,
  type ComposeIntent,
  type SendOptions,
} from './store'
import { Thread } from './Thread'
import { PairingHint } from './Pairing'
import { useJobs } from './useJobs'
import { subagentCountLabel } from './work'

function ServerBanner({
  status,
  onOpenConnection,
}: {
  status: MaruServerStatus
  onOpenConnection(): void
}) {
  const summary = serverOfflineSummary(status)
  if (!summary) return null
  return (
    <div className="connection-banner" role="status" data-kind={status.kind}>
      <span className="connection-dot" aria-hidden="true" />
      <span>
        {summary.text}
        {summary.detail && <span className="connection-action"> {summary.detail}</span>}
      </span>
      {summary.tone === 'error' ? (
        <button type="button" className="link-button" onClick={onOpenConnection}>
          Connection settings
        </button>
      ) : null}
    </div>
  )
}

function ConnectionBanner({
  link,
  onOpenConnection,
  onRequestScopeUpgrade,
}: {
  link: BotConnection
  onOpenConnection(): void
  onRequestScopeUpgrade(): void
}) {
  if (link.backend === 'maru-server') {
    return <ServerBanner status={link.status} onOpenConnection={onOpenConnection} />
  }
  const connection = link.connection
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
    <div className="conversation-empty">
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

type ChatComposerProps = Omit<
  ComponentProps<typeof Composer>,
  'placeholder' | 'leading' | 'trailing' | 'notice' | 'onSend'
> & {
  agent: Agent | null
  sessionKey: string | null
  link: BotConnection
  modelMenuOpen: boolean
  onModelMenuOpenChange(open: boolean): void
  onSend(text: string, files: File[], newSession: SessionSettings): void
}

/** The conversation's composer with this chat's model, effort, and permission controls. */
function ChatComposer({
  agent,
  sessionKey,
  link,
  modelMenuOpen,
  onModelMenuOpenChange,
  onSend,
  ...props
}: ChatComposerProps) {
  const controls = useChatControls(agent?.id ?? null, sessionKey, link)
  const name = agent?.name ?? 'agent'
  return (
    <Composer
      {...props}
      placeholder={`Message ${name}`}
      leading={agent && <PermissionControl model={controls} agentName={name} />}
      trailing={
        agent && (
          <ModelControls
            model={controls}
            menuOpen={modelMenuOpen}
            onMenuOpenChange={onModelMenuOpenChange}
          />
        )
      }
      notice={controls.error}
      onSend={(text, files) => onSend(text, files, controls.settings)}
    />
  )
}

function EmptyConversation({ agent }: { agent: Agent | null }) {
  const appearance = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '')
  return (
    <div className="conversation-empty">
      {agent && <AgentAvatar id={agent.id} name={agent.name} size="xl" />}
      <h1 className="page-title">{agent ? appearance.displayName : 'New chat'}</h1>
      <p className="page-subtitle">Start a new conversation. Drop files anywhere to attach them.</p>
    </div>
  )
}

function composerIntent(intent: ComposeIntent | null): ComposerIntent | null {
  if (!intent) return null
  if (intent.kind === 'edit') {
    return { kind: 'edit', id: intent.message.id, text: stripGroupPreamble(intent.message.text) }
  }
  return {
    kind: 'reply',
    id: intent.reply.id,
    sender: intent.reply.sender ?? 'message',
    quote: replyQuote(intent.reply.text),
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
        store.dispatch({ type: 'rail-tab', tab: 'workers' })
      }}
    >
      <Icon name="subagents" size={14} />
      {subagentCountLabel(count)}
    </button>
  )
}

export function Conversation({
  onOpenConnection,
  visible = true,
}: {
  onOpenConnection(): void
  visible?: boolean
}) {
  const { store, platform, workers: workersApi } = useAssistant()
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const composer = useRef<ComposerHandle>(null)
  const [dragging, setDragging] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const view = state.view
  const agent = selectCurrentAgent(state)
  const agentName = useResolvedAppearance(agent?.id ?? '', agent?.name ?? '').displayName
  const transcript = selectTranscript(state)
  const isGroup = view?.kind === 'group'
  const groups = useSyncExternalStore(subscribeBotGroups, loadBotGroups, loadBotGroups)
  const appearanceMap = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  const activeGroup =
    view?.kind === 'group' ? (groups.find((group) => group.id === view.groupId) ?? null) : null
  const groupMembers = useMemo<readonly GroupMemberName[]>(() => {
    if (!activeGroup) return EMPTY_MENTION_MEMBERS
    const byId = new Map(state.index.agents.map((candidate) => [candidate.id, candidate]))
    return activeGroup.memberIds.map((id) => {
      const name = byId.get(id)?.name ?? id
      const displayName = resolveAgentAppearance(id, name, appearanceMap[id]).displayName
      return { id, name, displayName }
    })
  }, [activeGroup, state.index.agents, appearanceMap])
  const openKey = openSessionKey(state)
  const running = selectActiveRun(state, openKey) !== null
  const runningSubagents = selectRunningSubagentCount(state, openKey)
  const showComposer = view !== null
  const link: BotConnection = isServerTeam(activeGroup)
    ? {
        backend: 'maru-server',
        connected: state.index.server?.kind === 'connected',
        status: state.index.server ?? { kind: 'off' },
      }
    : botConnection(state.index, agent)
  const connected = link.connected
  const compose = state.compose?.sessionKey === openKey ? state.compose : null
  const messages = transcript?.status === 'ready' ? transcript.messages : null
  const sessionReactions = openKey ? state.reactions[openKey] : undefined
  const wasRunning = useRef(running)
  const suppressAutoDispatch = useRef(new Set<string>())
  const agentId = agent?.id ?? null
  const jobsSnapshot = useJobs(agentId, openKey)
  const { listing: runsListing } = useRuns()
  const workers = useMemo(
    () => (jobsSnapshot?.workers ?? []).map((worker) => settleWorker(worker, runsListing)),
    [jobsSnapshot, runsListing],
  )
  const items = useMemo(() => {
    const timeline = selectTimeline(state, now)
    return placeWorkerStarts(timeline, workers, openKey)
  }, [state, now, workers, openKey])
  const computerStore = useBotComputerStore()
  const dock = workerDock(
    workers,
    now,
    (agentId && computerStore.seenWorkerEnds[agentId]) || new Set(),
  )
  const markDockSeen = () => {
    if (!agentId || dock.kind === 'hidden') return
    const local = dock.finished.filter((worker) => worker.seen === undefined)
    botComputerStore.markWorkersSeen(agentId, local.map(workerEndKey))
    for (const worker of dock.finished) {
      if (worker.seen === false) void workersApi?.dismiss({ agentId, workerId: worker.id })
    }
  }
  const dockListsSubagents =
    dock.kind === 'live' && dock.running.some((worker) => worker.kind === 'subagent')
  const computerView = agent && computerStore.view?.agentId === agent.id ? computerStore.view : null
  const computer = useMemo(
    () =>
      agent && computerView
        ? resolveBotComputer({
            agent,
            runs: Object.values(state.runs),
            messages,
            workers,
            workerId: focusedWorkerId(computerView),
          })
        : null,
    [agent, computerView, state.runs, messages, workers],
  )
  const computerNow = useNow(computer?.live ?? false, 1000)
  const paneWorkers = useMemo(() => chatWorkers(workers).reverse(), [workers])
  const slot = botComputerSlot(computerView?.focus ?? null, computer)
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

  useEffect(() => {
    if (jobsSnapshot) botComputerStore.reportWorkers(jobsSnapshot.agentId, workers)
  }, [jobsSnapshot, workers])

  useEffect(() => {
    if (!agentId) return
    return () => botComputerStore.leave(agentId)
  }, [agentId])

  const actions = useMemo<MessageActions | null>(() => {
    if (!openKey) return null
    const senderName = (message: Message) =>
      message.role === 'user' ? userBubbleName(message) : agentName || 'Assistant'
    const startEdit = (message: Message) => {
      store.dispatch({ type: 'compose', intent: { kind: 'edit', sessionKey: openKey, message } })
    }
    return {
      senderName,
      speakerAgentId: () => null,
      targets,
      reactions: sessionReactions ?? {},
      reply(message) {
        const reply = replyRef(message, senderName(message))
        store.dispatch({ type: 'compose', intent: { kind: 'reply', sessionKey: openKey, reply } })
        composer.current?.focus()
      },
      edit: startEdit,
      regenerate: (message) => void store.regenerate(message.id),
      retryFailed: (failure) =>
        void (failure.turnId ? store.retryTurn(failure.turnId) : store.retryLastTurn()),
      changeModel: () => setModelMenuOpen(true),
      react: (message, emoji) => void store.react(message.id, emoji),
    }
  }, [openKey, agentName, targets, sessionReactions, store])

  const editLast = () => {
    const message = messages?.find((candidate) => candidate.id === targets.editable)
    if (message && actions) actions.edit(message)
  }

  const threadKey = view?.session?.key ?? null
  const older = (threadKey && state.historyPaging[threadKey]?.older) || 'hidden'
  const onLoadOlder = useCallback(() => {
    if (threadKey) store.loadOlder(threadKey)
  }, [store, threadKey])
  const reportFollowing = useCallback(
    (following: boolean) => {
      if (threadKey) store.reading(threadKey, following)
    },
    [store, threadKey],
  )

  const conversationId =
    view?.session?.kind === 'existing'
      ? view.session.key
      : `new:${view?.kind === 'agent' ? view.agentId : view?.kind === 'group' ? view.groupId : ''}`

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
  } else if (!view.session || (transcript?.status === 'ready' && items.length === 0)) {
    body = isGroup ? (
      <div className="conversation-empty">
        <Icon name="chat" size={28} />
        <h2 className="page-title">Team chat</h2>
        <p className="page-subtitle">
          {isServerTeam(activeGroup)
            ? 'The leader answers posts that name no bot. A named bot answers from its own chat.'
            : 'Messages go to the coordinator with a member roster preamble. Replies show which bot spoke.'}
        </p>
      </div>
    ) : (
      <EmptyConversation agent={agent} />
    )
  } else if (transcript?.status === 'ready') {
    body = (
      <Thread
        key={view.session.key}
        items={items}
        label="Conversation"
        actions={actions}
        mentionMembers={groupMembers}
        older={older}
        onLoadOlder={onLoadOlder}
        onFollowingChange={reportFollowing}
        visible={visible}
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
    <main
      className="conversation"
      data-dragging={dragging || undefined}
      data-worker-pane={slot ? 'open' : undefined}
      {...dropHandlers}
    >
      <div className="conversation-main">
        <ConnectionBanner
          link={link}
          onOpenConnection={onOpenConnection}
          onRequestScopeUpgrade={() => {
            void store.requestScopeUpgrade()
          }}
        />
        {body}
        {showComposer && (
          <div className="composer-dock">
            {agent && (
              <WorkerDock key={agent.id} agentId={agent.id} dock={dock} onSeen={markDockSeen} />
            )}
            {runningSubagents > 0 && !dockListsSubagents && (
              <SubagentChip count={runningSubagents} />
            )}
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
            <ChatComposer
              key={conversationId}
              ref={composer}
              draftKey={`chat:${conversationId}`}
              agent={agent}
              sessionKey={view.session?.kind === 'existing' ? view.session.key : null}
              link={link}
              modelMenuOpen={modelMenuOpen}
              onModelMenuOpenChange={setModelMenuOpen}
              mentionMembers={isGroup ? groupMembers : undefined}
              running={running}
              disabled={!connected}
              onSend={(text, files, newSession) => {
                markDockSeen()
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
              onNewTopic={
                agent ? () => store.dispatch({ type: 'new-topic', agentId: agent.id }) : undefined
              }
              newTopicShortcut={platform === 'darwin' ? '⌘⇧N' : 'Ctrl+Shift+N'}
            />
          </div>
        )}
        {dragging && (
          <div className="drop-overlay" aria-hidden="true">
            <Icon name="paperclip" size={22} />
            Drop files to attach
          </div>
        )}
      </div>
      {agent && slot?.kind === 'workers' ? (
        <WorkerPane agentId={agent.id} workers={paneWorkers} workerId={slot.workerId} />
      ) : null}
      {agent && slot?.kind === 'computer' && computer ? (
        <BotComputerPreview computer={computer} agentId={agent.id} now={computerNow} />
      ) : null}
      {agent && computer && computerView?.level === 'takeover' ? (
        <BotComputerTakeover computer={computer} agentId={agent.id} now={computerNow} />
      ) : null}
    </main>
  )
}
