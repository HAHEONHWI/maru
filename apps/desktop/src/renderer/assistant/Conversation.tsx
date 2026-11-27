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
import { botDisplayName, readableBotName } from '../../shared/botDisplayName'
import { ApprovalDock } from '../approvals'
import { userBubbleName, type Agent, type Message } from '../../shared/assistant'
import { stripGroupPreamble, type GroupMemberName } from '../../shared/groupRouting'
import type { MaruServerApi, MaruServerStatus } from '../../shared/connection'
import { agentAppearanceStore, useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { ModelControls } from './ChatControls'
import { Composer, type ComposerHandle, type ComposerIntent } from './Composer'
import { ArtifactOriginContext } from './artifactOrigins'
import { composerFill } from './composerFill'
import { useChatControls } from './useChatControls'
import {
  botConnection,
  serverOfflineSummary,
  useMaruServerView,
  type BotConnection,
} from './connection'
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
import { directMentionMembers } from './directMentions'
import { EMPTY_MENTION_MEMBERS, type MentionTarget, type MessageActions } from './thread-context'
import { messageTargets, replyQuote, replyRef } from './messages'
import {
  openSessionKey,
  selectActiveRun,
  selectAgents,
  selectCurrentAgent,
  selectOpenSubagent,
  selectRunningSubagentCount,
  selectTimeline,
  selectTranscript,
  type ComposeIntent,
  type SendOptions,
} from './store'
import { GetStarted } from './GetStarted'
import { resolvePlaceApi } from './fakePlace'
import { closeGetStarted, useGetStartedPrefs } from './getStartedPrefs'
import { requestNewBot, requestOpenSettings } from './settingsNav'
import { useSubscriptions } from './useSubscriptions'
import { getStartedComplete, getStartedShown, getStartedSteps } from '../../shared/get-started'
import { MovedBanner } from './MovedBanner'
import { Thread } from './Thread'
import { SubagentsPanel } from './SubagentsPanel'
import { useJobs } from './useJobs'
import { subagentCountLabel } from './work'

function ServerBanner({
  status,
  api,
  onOpenConnection,
}: {
  status: MaruServerStatus
  api: MaruServerApi | null
  onOpenConnection(): void
}) {
  if (status.kind === 'moved') {
    return <MovedBanner moved={status.moved} api={api} onChooseReach={onOpenConnection} />
  }
  const summary = serverOfflineSummary(status)
  if (!summary) return null
  return (
    <div className="connection-banner" role="status" data-kind={status.kind}>
      <span className="connection-dot" aria-hidden="true" />
      <span
        className="connection-text"
        title={summary.detail ? `${summary.text} ${summary.detail}` : summary.text}
      >
        {summary.text}
        {summary.detail && <span className="connection-action"> {summary.detail}</span>}
      </span>
      {summary.tone === 'error' ? (
        <button type="button" className="link-button connection-link" onClick={onOpenConnection}>
          Connection settings
        </button>
      ) : null}
    </div>
  )
}

function emptyServerStatus(status: MaruServerStatus): {
  tone: 'ok' | 'pending' | 'error'
  label: string
} {
  switch (status.kind) {
    case 'connected':
      return { tone: 'ok', label: 'Maru Server connected' }
    case 'connecting':
      return { tone: 'pending', label: 'Maru Server connecting…' }
    case 'reconnecting':
      return { tone: 'pending', label: 'Maru Server offline' }
    case 'off':
    case 'refused':
    case 'moved':
      return { tone: 'error', label: 'Maru Server offline' }
  }
}

function emptyCopy(
  status: MaruServerStatus,
  hasBots: boolean,
): {
  title: string
  subtitle: string
} {
  const summary = serverOfflineSummary(status)
  if (hasBots) {
    if (status.kind === 'connected') {
      return {
        title: 'Select a bot or Team',
        subtitle: 'Pick a bot or Team in the sidebar to open its chat, or create a new bot.',
      }
    }
    if (status.kind === 'connecting') {
      return {
        title: 'Select a bot or Team',
        subtitle:
          'Connecting to Maru Server. Pick a bot or Team in the sidebar, or open Connection settings.',
      }
    }
    return {
      title: summary?.text ?? 'Maru Server is not paired on this device.',
      subtitle:
        summary?.detail ??
        'Pick a bot or Team in the sidebar, or open Connection settings to reconnect.',
    }
  }
  if (status.kind === 'connected') {
    return {
      title: 'No bots on Maru Server yet',
      subtitle: 'Create your first bot to start chatting, or connect a model account in Settings.',
    }
  }
  if (status.kind === 'connecting') {
    return {
      title: 'Connecting to Maru Server…',
      subtitle: 'Your bots and Teams appear here once the server connects.',
    }
  }
  return {
    title: summary?.text ?? 'Maru Server is not paired on this device.',
    subtitle:
      summary?.detail ??
      'Pair Maru Server in Connection settings, then create a bot or connect a model account.',
  }
}

export function ServerEmptyState({
  status,
  hasBots,
  onOpenConnection,
  onNewBot,
  onOpenAccount,
}: {
  status: MaruServerStatus
  hasBots: boolean
  onOpenConnection(): void
  onNewBot?(): void
  onOpenAccount?(): void
}) {
  const serverStatus = emptyServerStatus(status)
  const copy = emptyCopy(status, hasBots)
  return (
    <div className="conversation-empty">
      <div className="conversation-empty-server">
        <div
          className="conversation-empty-status"
          role="status"
          data-kind={status.kind}
          data-tone={serverStatus.tone}
        >
          <span className="conversation-empty-dot" aria-hidden="true" />
          <span>{serverStatus.label}</span>
        </div>
        {status.kind !== 'connected' ? (
          <button type="button" className="link-button" onClick={onOpenConnection}>
            Open Connection settings
          </button>
        ) : null}
      </div>
      <h2 className="page-title">{copy.title}</h2>
      <p className="page-subtitle">{copy.subtitle}</p>
      <div className="conversation-empty-actions">
        <button
          type="button"
          className="text-button"
          data-variant={hasBots ? undefined : 'primary'}
          onClick={onNewBot}
        >
          {hasBots ? 'Create a bot' : 'Create your first bot'}
        </button>
        <button type="button" className="text-button" onClick={onOpenAccount}>
          Connect account
        </button>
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
  link: BotConnection
  modelMenuOpen: boolean
  onModelMenuOpenChange(open: boolean): void
  onSend(text: string, files: File[]): void
}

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
      onSend={onSend}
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

function SubagentChip({ count, agentId }: { count: number; agentId: string }) {
  return (
    <button
      type="button"
      className="subagent-chip"
      onClick={() => botComputerStore.open(agentId, 'preview', { kind: 'workers' })}
    >
      <Icon name="subagents" size={14} />
      {subagentCountLabel(count)}
    </button>
  )
}

export function Conversation({
  onOpenConnection,
  onNewBot,
  onOpenAccount,
  visible = true,
}: {
  onOpenConnection(): void
  onNewBot?(): void
  onOpenAccount?(): void
  visible?: boolean
}) {
  const { store, workers: workersApi, connection } = useAssistant()
  const state = useAssistantState()
  const serverView = useMaruServerView(connection?.maruServer)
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
      const stored = byId.get(id)?.name
      const name = stored ?? id
      const displayName = botDisplayName(
        resolveAgentAppearance(id, readableBotName(stored) ?? '', appearanceMap[id]).displayName,
        stored,
      )
      return { id, name, displayName }
    })
  }, [activeGroup, state.index.agents, appearanceMap])
  const selfId = view?.kind === 'agent' ? view.agentId : ''
  const directMembers = useMemo(
    () =>
      selfId.length === 0
        ? EMPTY_MENTION_MEMBERS
        : directMentionMembers(state.index.agents, selfId, appearanceMap),
    [selfId, state.index.agents, appearanceMap],
  )
  const mentionMembers = isGroup ? groupMembers : directMembers
  // Sent messages mark only bots that still exist, so a removed bot's name stays plain text.
  const threadMentionMembers = useMemo(() => {
    const known = new Set(state.index.agents.map((candidate) => candidate.id))
    return mentionMembers.filter((member) => known.has(member.id))
  }, [mentionMembers, state.index.agents])
  const mentionTeams = useMemo<readonly GroupMemberName[]>(
    () => groups.map((group) => ({ id: group.id, name: group.name, displayName: group.name })),
    [groups],
  )
  const openMention = useCallback(
    (target: MentionTarget) => {
      if (target.kind === 'agent') {
        if (!store.getState().index.agents.some((candidate) => candidate.id === target.id)) return
        store.dispatch({ type: 'select-agent', agentId: target.id })
        return
      }
      const group = loadBotGroups().find((candidate) => candidate.id === target.id)
      if (!group) return
      store.dispatch({
        type: 'select-group',
        groupId: group.id,
        coordinatorId: group.coordinatorId,
        sessionKey: group.sessionKey,
      })
    },
    [store],
  )
  const openKey = openSessionKey(state)
  const running = selectActiveRun(state, openKey) !== null
  const runningSubagents = selectRunningSubagentCount(state, openKey)
  const showComposer = view !== null
  const link = botConnection(state.index, serverView)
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
  const showChild = selectOpenSubagent(state) !== null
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

  useEffect(() => {
    if (!composer.current) return
    // Read the handle at fill time: the composer replaces it on every render, so a handle
    // captured here would append to the draft as it was when the conversation opened.
    return composerFill.bind(`chat:${conversationId}`, {
      setText: (report) => composer.current?.setText(report),
    })
  }, [conversationId])

  const botCount = selectAgents(state).length
  const hasBots = botCount > 0
  const openAccount = onOpenAccount ?? (() => requestOpenSettings('account'))
  const getStartedPrefs = useGetStartedPrefs()
  const placeApi = useMemo(() => resolvePlaceApi(), [])
  const { snapshot: subscriptions, loading: subscriptionsLoading } = useSubscriptions()
  const getStartedOpen = getStartedShown(getStartedPrefs)
  const steps = useMemo(
    () =>
      getStartedSteps({
        server: link.status,
        accounts: subscriptions.accounts.map((group) => ({
          label: group.providerLabel,
          tone: group.tone,
        })),
        bots: botCount,
      }),
    [link.status, subscriptions.accounts, botCount],
  )
  const stepsDone = getStartedComplete(steps)
  useEffect(() => {
    if (getStartedOpen && stepsDone && !subscriptionsLoading) void closeGetStarted('completed')
  }, [getStartedOpen, stepsDone, subscriptionsLoading])
  let body
  if (!view && getStartedOpen && !stepsDone) {
    body = (
      <GetStarted
        steps={steps}
        status={link.status}
        placeApi={placeApi}
        onOpenConnection={onOpenConnection}
        onOpenAccount={openAccount}
        onNewBot={() => {
          if (!requestNewBot('assistant')) onNewBot?.()
        }}
        onSkip={() => void closeGetStarted('dismissed')}
      />
    )
  } else if (!view) {
    body = (
      <ServerEmptyState
        status={link.status}
        hasBots={hasBots}
        onOpenConnection={onOpenConnection}
        onNewBot={onNewBot}
        onOpenAccount={openAccount}
      />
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
        mentionMembers={threadMentionMembers}
        mentionTeams={mentionTeams}
        onOpenMention={openMention}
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
      data-worker-pane={slot || showChild ? 'open' : undefined}
      {...dropHandlers}
    >
      <div className="conversation-main">
        {view ? (
          <ServerBanner
            status={link.status}
            api={connection?.maruServer ?? null}
            onOpenConnection={onOpenConnection}
          />
        ) : null}
        <ArtifactOriginContext.Provider value={`chat:${conversationId}`}>
          {body}
        </ArtifactOriginContext.Provider>
        {showComposer && (
          <div className="composer-dock">
            {openKey && <ApprovalDock sessionKey={openKey} botName={agent?.name ?? null} />}
            {agent && (
              <WorkerDock key={agent.id} agentId={agent.id} dock={dock} onSeen={markDockSeen} />
            )}
            {agent && runningSubagents > 0 && !dockListsSubagents && (
              <SubagentChip count={runningSubagents} agentId={agent.id} />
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
              mentionMembers={mentionMembers}
              running={running}
              disabled={!connected}
              onSend={(text, files) => {
                markDockSeen()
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
          </div>
        )}
        {dragging && (
          <div className="drop-overlay" aria-hidden="true">
            <Icon name="paperclip" size={22} />
            Drop files to attach
          </div>
        )}
      </div>
      {showChild ? (
        <div className="worker-pane">
          <SubagentsPanel />
        </div>
      ) : null}
      {agent && !showChild && slot?.kind === 'workers' ? (
        <WorkerPane agentId={agent.id} workers={paneWorkers} workerId={slot.workerId} />
      ) : null}
      {agent && !showChild && slot?.kind === 'computer' && computer ? (
        <BotComputerPreview computer={computer} agentId={agent.id} now={computerNow} />
      ) : null}
      {agent && computer && computerView?.level === 'takeover' ? (
        <BotComputerTakeover computer={computer} agentId={agent.id} now={computerNow} />
      ) : null}
    </main>
  )
}
