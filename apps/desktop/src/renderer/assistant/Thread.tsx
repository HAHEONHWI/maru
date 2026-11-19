import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { flushSync } from 'react-dom'
import type { Run, RunFailure } from '../../shared/assistant'
import type { GroupMemberName } from '../../shared/groupRouting'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { BriefingCard } from './BriefingCard'
import { useAssistantSelector } from './context'
import type { BriefingFeedItem } from './briefingFeed'
import { Icon } from './icons'
import { Bubble } from './MessageBubble'
import { SystemEvent } from './SystemEvent'
import {
  EMPTY_MENTION_MEMBERS,
  ThreadContext,
  type MessageActions,
  type ThreadServices,
} from './thread-context'
import type { TimelineItem } from './timeline'
import {
  isAtTrueBottom,
  isNearBottom,
  reduceStick,
  touchScrollsAway,
  trailingUserMessageId,
  wheelScrollsAway,
  type StickEvent,
  type StickState,
} from './stickToBottom'
import { firstMountedKey, mountedStart, nextChunkRows, nextMountedKey } from './progressiveRows'
import { NEAR_TOP_PX, type OlderStatus } from './olderHistory'
import { reuseItems, reuseList } from './stableItems'
import { WorkTrace } from './WorkTrace'

export type ThreadItem = TimelineItem | BriefingFeedItem

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

const initialStick: StickState = { following: true, hasNew: false, unseen: [] }

function StreamingRun({ run }: { run: Run }) {
  const { mentionMembers } = useContext(ThreadContext)
  return (
    <div className="message" data-role="assistant">
      <p className="run-progress">
        <span className="spinner" aria-hidden="true" />
        {run.progress ?? 'Thinking…'}
      </p>
      {run.draft && (
        <div className="bubble" data-streaming="true">
          <Suspense fallback={<p className="plain-text">{run.draft}</p>}>
            <Markdown
              text={run.draft}
              mentionMembers={mentionMembers.length > 0 ? mentionMembers : undefined}
            />
          </Suspense>
        </div>
      )}
    </div>
  )
}

function TypingRow({ agentId }: { agentId: string }) {
  const agents = useAssistantSelector((state) => state.index.agents)
  const agent = agents.find((candidate) => candidate.id === agentId)
  const appearance = useResolvedAppearance(agentId, agent?.name ?? agentId)
  const name = appearance.displayName || agentId
  const label = `${name} is typing`
  return (
    <div className="typing-row" role="status" aria-label={label}>
      <AgentAvatar id={agentId} name={agent?.name ?? agentId} size="xs" />
      <span>{label}</span>
    </div>
  )
}

function RunErrorRow({ failure, retry }: { failure: RunFailure; retry: boolean }) {
  const { actions } = useContext(ThreadContext)
  const onRetry = retry ? actions?.retryFailed : undefined
  return (
    <div className="run-error" role="alert">
      <Icon name="alert" size={14} />
      <div className="run-error-text">
        <p className="run-error-title">
          {failure.model ? `${failure.model} failed to answer` : 'The model failed to answer'}
        </p>
        <p className="run-error-detail">{failure.error}</p>
      </div>
      {onRetry && (
        <button type="button" className="text-button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

/** Memoised so a row renders again only when its own item or its tab stop changes. */
const Item = memo(function Item({
  item,
  active,
  onActivate,
}: {
  item: ThreadItem
  active: boolean
  onActivate(id: string): void
}) {
  switch (item.kind) {
    case 'day-stamp':
      return <div className="day-stamp">{item.label}</div>
    case 'new-divider':
      return (
        <div className="new-divider" role="separator" aria-label="New messages" data-divider="new">
          <span>New</span>
        </div>
      )
    case 'topic-divider':
      return (
        <div className="topic-divider" role="separator" aria-label="New topic" data-divider="topic">
          <span>New topic</span>
        </div>
      )
    case 'system-line':
      return <p className="system-line">{item.message.text}</p>
    case 'system-event':
      return <SystemEvent event={item.event} work={item.work} />
    case 'no-reply':
      return (
        <p className="no-reply-line" data-message-id={item.message.id}>
          No reply
        </p>
      )
    case 'bubble':
      return (
        <Bubble
          message={item.message}
          delivery={item.delivery}
          active={active}
          onActivate={onActivate}
          speakerAgentId={'speakerAgentId' in item ? item.speakerAgentId : undefined}
        />
      )
    case 'work':
      return <WorkTrace work={item.work} />
    case 'streaming-run':
      return <StreamingRun run={item.run} />
    case 'typing':
      return <TypingRow agentId={item.agentId} />
    case 'run-error':
      return <RunErrorRow failure={item.failure} retry={item.retry} />
    case 'briefing-card':
      return <BriefingCard run={item.run} />
  }
})

/** Changes whenever the bottom of the thread grows, so the view can follow it. */
function tailSignature(items: ThreadItem[]): string {
  const last = items.at(-1)
  const incoming = items.findLast((item) => incomingId(item) !== null)
  const work = items.findLast((item) => item.kind === 'work')
  const draft = last?.kind === 'streaming-run' ? last.run.draft.length : 0
  const steps = work?.kind === 'work' ? work.work.steps.length + work.work.subagents.length : 0
  const card = last?.kind === 'briefing-card' ? last.run.output.text.length : 0
  const typing = items.flatMap((item) => (item.kind === 'typing' ? [item.key] : [])).join(',')
  return `${last?.key}:${draft}:${steps}:${card}:${incoming?.key}:${typing}`
}

function focusableId(item: ThreadItem): string | null {
  if (item.kind === 'bubble') return item.message.id
  if (item.kind === 'briefing-card') return item.run.id
  return null
}

/** Messages the new-messages pill counts: every focusable item except the user's own bubbles. */
function incomingId(item: ThreadItem): string | null {
  if (item.kind === 'bubble' && item.message.role === 'user') return null
  return focusableId(item)
}

function incomingIds(items: ThreadItem[]): string[] {
  return items.flatMap((item) => {
    const id = incomingId(item)
    return id ? [id] : []
  })
}

function newMessagesLabel(count: number): string {
  return count === 1 ? 'New message' : `${count} new messages`
}

type ScrollCue = {
  label: string
  count: string | null
  dot: boolean
  pendingText: string | null
}

function scrollCue(unseen: number, hasNew: boolean, typing: boolean): ScrollCue {
  if (typing) return { label: 'Scroll to bottom', count: null, dot: hasNew, pendingText: null }
  if (unseen > 0) {
    const count = newMessagesLabel(unseen)
    return { label: `Scroll to bottom, ${count}`, count, dot: false, pendingText: null }
  }
  if (hasNew) {
    return {
      label: 'Scroll to bottom, new messages',
      count: null,
      dot: true,
      pendingText: 'New messages',
    }
  }
  return { label: 'Scroll to bottom', count: null, dot: false, pendingText: null }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

const FLASH_MS = 1600

type ProgrammaticScroll = {
  ignore: boolean
  generation: number
}

function maxScrollTop(element: HTMLElement): number {
  return Math.max(0, element.scrollHeight - element.clientHeight)
}

function isAtBottom(element: HTMLElement): boolean {
  return isAtTrueBottom({
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  })
}

/** Size of the first chunk of older rows; later chunks are sized from how long this one took. */
const FIRST_CHUNK_ROWS = 16

function messageElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]'))
}

function scrollToBottom(
  element: HTMLElement,
  programmatic: ProgrammaticScroll,
  behavior: ScrollBehavior = 'auto',
) {
  const generation = ++programmatic.generation
  programmatic.ignore = true

  const finish = () => {
    if (programmatic.generation !== generation) return
    if (!isAtBottom(element)) element.scrollTop = maxScrollTop(element)
    if (programmatic.generation !== generation || !isAtBottom(element)) return
    programmatic.ignore = false
  }

  // Follow, send, and reduced motion jump instantly. The button asks for a smooth scroll.
  if (behavior !== 'smooth' || typeof element.scrollTo !== 'function') {
    element.scrollTop = maxScrollTop(element)
    requestAnimationFrame(finish)
    return
  }

  element.scrollTo({ top: maxScrollTop(element), behavior: 'smooth' })
  let timer = 0
  const onEnd = () => {
    element.removeEventListener('scrollend', onEnd)
    if (programmatic.generation !== generation) return
    window.clearTimeout(timer)
    finish()
  }
  element.addEventListener('scrollend', onEnd)
  timer = window.setTimeout(() => {
    if (programmatic.generation !== generation) return
    element.removeEventListener('scrollend', onEnd)
    finish()
  }, 1200)
}

function scrollAfterCommit(
  programmatic: ProgrammaticScroll,
  commit: () => HTMLElement | null,
  behavior: ScrollBehavior,
) {
  programmatic.ignore = true
  const element = commit()
  if (!element) {
    programmatic.ignore = false
    return
  }
  scrollToBottom(element, programmatic, behavior)
}

/** Move DOM focus onto a message. Streaming / stick-to-bottom must never call this. */
function focusMessage(
  element: HTMLElement,
  options: { preventScroll?: boolean; keyboard: boolean },
): void {
  element.focus({
    preventScroll: options.preventScroll ?? false,
    // Mouse / script jumps stay ring-free; arrow-key moves keep a visible ring.
    focusVisible: options.keyboard,
  })
}

/** Mount one Thread per session (keyed by session) once its transcript is ready. */
export function Thread({
  items: latestItems,
  label,
  actions = null,
  mentionMembers = EMPTY_MENTION_MEMBERS,
  onFollowingChange,
  older = 'hidden',
  onLoadOlder,
}: {
  items: ThreadItem[]
  label: string
  actions?: MessageActions | null
  /** Group chats: member bots whose `@mentions` render as highlighted chips. */
  mentionMembers?: readonly GroupMemberName[]
  /** Called with whether the view follows the bottom, on mount and whenever that changes. */
  onFollowingChange?(following: boolean): void
  /**
   * Older Gateway pages. `hidden` until a read reports whether more exist.
   * `more` asks `onLoadOlder` near the top; `loading` and `start` are markers.
   */
  older?: OlderStatus
  onLoadOlder?(): void
}) {
  // The timeline is rebuilt on every store change; rows that did not change keep their identity.
  const itemsRef = useRef<ThreadItem[]>([])
  const idsRef = useRef<string[]>([])
  const items = useMemo(() => {
    itemsRef.current = reuseItems(itemsRef.current, latestItems)
    return itemsRef.current
  }, [latestItems])
  const scroller = useRef<HTMLDivElement>(null)
  const stickRef = useRef<StickState>(initialStick)
  const programmaticScroll = useRef<ProgrammaticScroll>({ ignore: false, generation: 0 })
  const topEdge = useRef({
    first: null as string | null,
    last: null as string | null,
    scrollHeight: 0,
    scrollTop: 0,
  })
  const olderLock = useRef(false)
  const olderBurst = useRef(0)
  const onLoadOlderRef = useRef(onLoadOlder)
  onLoadOlderRef.current = onLoadOlder
  // A long thread mounts its newest rows first; `fromKey` is the first mounted row (null: all).
  const [fromKey, setFromKey] = useState(() => firstMountedKey(latestItems))
  const fromKeyRef = useRef(fromKey)
  const rows = useMemo(() => {
    const start = mountedStart(items, fromKey)
    return start === 0 ? items : items.slice(start)
  }, [items, fromKey])
  /** Mounts `next` and everything below it now, keeping what the user sees where it is. */
  const mountFrom = useCallback((next: string | null) => {
    if (fromKeyRef.current === null) return
    fromKeyRef.current = next
    const element = scroller.current
    const height = element?.scrollHeight ?? 0
    const top = element?.scrollTop ?? 0
    flushSync(() => setFromKey(next))
    if (!element) return
    if (stickRef.current.following) {
      scrollToBottom(element, programmaticScroll.current)
      return
    }
    // The browser's scroll anchoring usually holds the view; do it by hand when it did not.
    const grew = element.scrollHeight - height
    if (grew > 0 && element.scrollTop === top) {
      programmaticScroll.current.ignore = true
      element.scrollTop = top + grew
      requestAnimationFrame(() => {
        programmaticScroll.current.ignore = false
      })
    }
  }, [])
  const mountAll = useCallback(() => mountFrom(null), [mountFrom])
  const touchStartY = useRef<number | null>(null)
  const lastUserId = useRef<string | null>(null)
  const seenTail = useRef(false)
  const seenIds = useRef(new Set<string>())
  const [stick, setStick] = useState(initialStick)
  const applyStick = (event: StickEvent) => {
    const next = reduceStick(stickRef.current, event)
    const prev = stickRef.current
    if (
      next.following === prev.following &&
      next.hasNew === prev.hasNew &&
      next.unseen === prev.unseen
    ) {
      return
    }
    stickRef.current = next
    setStick(next)
  }
  const tail = tailSignature(items)
  const userMessageId = trailingUserMessageId(items)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const ids = useMemo(() => {
    const next = items.flatMap((item) => {
      const id = focusableId(item)
      return id ? [id] : []
    })
    // Same ids as before keep the same array, so the thread services below stay stable.
    idsRef.current = reuseList(idsRef.current, next)
    return idsRef.current
  }, [items])
  // The last message holds the tab stop until another one takes focus.
  const tabStop = activeId && ids.includes(activeId) ? activeId : (ids.at(-1) ?? null)

  const services = useMemo<ThreadServices>(() => {
    const known = new Set(ids)
    return {
      actions,
      mentionMembers,
      has: (id) => known.has(id),
      announce: setAnnouncement,
      jumpTo(id) {
        // A quoted message may sit in rows that are not mounted yet.
        if (known.has(id)) mountAll()
        const element = scroller.current?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(id)}"]`,
        )
        if (!element) {
          setAnnouncement('The quoted message is not in the loaded history.')
          return
        }
        applyStick({ type: 'user-scroll-away' })
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        element.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
        setActiveId(id)
        focusMessage(element, { preventScroll: true, keyboard: false })
        element.dataset.flash = 'true'
        window.setTimeout(() => delete element.dataset.flash, FLASH_MS)
      },
    }
  }, [actions, mentionMembers, ids, mountAll])

  /** Up and Down move between messages, Home and End jump to the first and last. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (!target.dataset.messageId || event.altKey || event.ctrlKey || event.metaKey) return
    let all = messageElements(event.currentTarget)
    let at = all.indexOf(target)
    // Moving above the first mounted row needs the older rows now.
    if (event.key === 'Home' || (event.key === 'ArrowUp' && at === 0)) {
      mountAll()
      all = messageElements(event.currentTarget)
      at = all.indexOf(target)
    }
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = all[at + 1]
    else if (event.key === 'ArrowUp') next = all[at - 1]
    else if (event.key === 'Home') next = all[0]
    else if (event.key === 'End') next = all.at(-1)
    else return
    event.preventDefault()
    if (!next) return
    if (event.key === 'ArrowUp' || event.key === 'Home') {
      applyStick({ type: 'user-scroll-away' })
    }
    setActiveId(next.dataset.messageId ?? null)
    focusMessage(next, { keyboard: true })
    next.scrollIntoView?.({ block: 'nearest' })
  }

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const divider = element.querySelector<HTMLElement>('[data-divider="new"]')
    if (divider) {
      programmaticScroll.current.ignore = true
      element.scrollTop = Math.max(0, divider.offsetTop - element.clientHeight / 3)
      requestAnimationFrame(() => {
        programmaticScroll.current.ignore = false
      })
      applyStick({ type: 'opened', pinToNewDivider: true })
    } else {
      scrollToBottom(element, programmaticScroll.current)
      applyStick({ type: 'opened', pinToNewDivider: false })
    }
    lastUserId.current = trailingUserMessageId(items)
    seenIds.current = new Set(incomingIds(items))
    // Read by `npm run bench:desktop` (scripts/bench-desktop.mjs).
    performance.mark('maru:thread-ready')
    // Mount once per Thread instance (session key remounts the component).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    if (userMessageId && userMessageId !== lastUserId.current) {
      lastUserId.current = userMessageId
      applyStick({ type: 'user-sent' })
      const element = scroller.current
      if (element) scrollToBottom(element, programmaticScroll.current)
      return
    }
    lastUserId.current = userMessageId
  }, [userMessageId])

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (!seenTail.current) {
      seenTail.current = true
      return
    }
    const newIds = incomingIds(items).filter((id) => !seenIds.current.has(id))
    for (const id of newIds) seenIds.current.add(id)
    if (stickRef.current.following) {
      scrollToBottom(element, programmaticScroll.current)
    } else {
      applyStick({ type: 'content-grew', newIds })
    }
    // `items` is read for the ids that came with this tail change, not as a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tail])

  // A pure prepend (older page, or a chunk of rows above) must not jump the viewport.
  // Runs after the scroll-to-bottom effects so a followed tail is already at the bottom.
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const first = rows[0]?.key ?? null
    const last = rows.at(-1)?.key ?? null
    const before = topEdge.current
    const grew = element.scrollHeight - before.scrollHeight
    const prepended =
      before.first !== null && first !== null && first !== before.first && last === before.last
    if (
      prepended &&
      !stickRef.current.following &&
      grew > 0 &&
      element.scrollTop === before.scrollTop
    ) {
      programmaticScroll.current.ignore = true
      element.scrollTop = before.scrollTop + grew
      requestAnimationFrame(() => {
        programmaticScroll.current.ignore = false
      })
    }
    topEdge.current = {
      first,
      last,
      scrollHeight: element.scrollHeight,
      scrollTop: element.scrollTop,
    }
  }, [rows])

  useEffect(() => {
    onFollowingChange?.(stick.following)
  }, [onFollowingChange, stick.following])

  // Older rows mount in chunks between frames, each sized to stay within a short time budget.
  const chunkRows = useRef(FIRST_CHUNK_ROWS)
  useEffect(() => {
    if (fromKey === null) {
      // Read by `npm run bench:desktop` (scripts/bench-desktop.mjs).
      performance.mark('maru:thread-complete')
      return
    }
    let timer = 0
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        const started = performance.now()
        const mounting = chunkRows.current
        mountFrom(nextMountedKey(itemsRef.current, fromKey, mounting))
        chunkRows.current = nextChunkRows(mounting, performance.now() - started)
      }, 0)
    })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [fromKey, mountFrom])

  useEffect(() => {
    const element = scroller.current
    if (!element) return

    const pauseAway = () => applyStick({ type: 'user-scroll-away' })

    const onWheel = (event: WheelEvent) => {
      if (wheelScrollsAway(event.deltaY)) pauseAway()
    }
    const onTouchStart = (event: TouchEvent) => {
      touchStartY.current = event.touches[0]?.clientY ?? null
    }
    const onTouchMove = (event: TouchEvent) => {
      const start = touchStartY.current
      const current = event.touches[0]?.clientY
      if (start == null || current == null) return
      if (touchScrollsAway(current - start)) pauseAway()
    }
    const onTouchEnd = () => {
      touchStartY.current = null
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!element.contains(event.target as Node)) return
      if (event.key === 'PageUp' || event.key === 'Home') pauseAway()
    }

    element.addEventListener('wheel', onWheel, { passive: true })
    element.addEventListener('touchstart', onTouchStart, { passive: true })
    element.addEventListener('touchmove', onTouchMove, { passive: true })
    element.addEventListener('touchend', onTouchEnd)
    element.addEventListener('keydown', onKey)
    return () => {
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('touchstart', onTouchStart)
      element.removeEventListener('touchmove', onTouchMove)
      element.removeEventListener('touchend', onTouchEnd)
      element.removeEventListener('keydown', onKey)
    }
  }, [])

  const requestOlderRef = useRef<() => void>(() => undefined)
  const requestOlder = () => {
    const element = scroller.current
    if (!element) return
    if (element.scrollTop > NEAR_TOP_PX) {
      olderBurst.current = 0
      olderLock.current = false
      return
    }
    if (older !== 'more' || fromKeyRef.current !== null) return
    if (olderLock.current || olderBurst.current >= 8 || !onLoadOlderRef.current) return
    olderLock.current = true
    olderBurst.current += 1
    onLoadOlderRef.current()
  }
  requestOlderRef.current = requestOlder

  useEffect(() => {
    if (older !== 'loading') olderLock.current = false
    requestOlderRef.current()
  }, [older, fromKey])

  const onScroll = () => {
    const element = scroller.current
    if (!element || programmaticScroll.current.ignore) return
    topEdge.current.scrollTop = element.scrollTop
    topEdge.current.scrollHeight = element.scrollHeight
    applyStick({
      type: 'near-bottom-changed',
      near: isNearBottom({
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }),
    })
    requestOlder()
  }

  const jumpToLatest = () => {
    scrollAfterCommit(
      programmaticScroll.current,
      () => {
        flushSync(() => {
          applyStick({ type: 'jump-to-latest' })
        })
        return scroller.current
      },
      prefersReducedMotion() ? 'auto' : 'smooth',
    )
  }

  const cue = scrollCue(
    stick.unseen.length,
    stick.hasNew,
    rows.some((item) => item.kind === 'typing'),
  )

  return (
    <ThreadContext.Provider value={services}>
      <div className="thread-frame">
        <div className="thread-scroll" ref={scroller} onScroll={onScroll}>
          {/* Arrow keys move focus between the messages inside the log. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
          <div
            className="thread"
            role="log"
            aria-label={label}
            aria-live="polite"
            onKeyDown={onKeyDown}
          >
            {fromKey === null && older === 'loading' && (
              <p className="history-older">
                <span className="spinner" aria-hidden="true" />
                Loading older messages
              </p>
            )}
            {fromKey === null && older === 'start' && (
              <p className="history-start">Start of conversation</p>
            )}
            {rows.map((item) => (
              <Item
                key={item.key}
                item={item}
                active={focusableId(item) === tabStop}
                onActivate={setActiveId}
              />
            ))}
          </div>
          <p className="sr-only" role="status">
            {announcement}
          </p>
        </div>
        {!stick.following && (
          <div className="scroll-to-bottom-bar">
            <button
              type="button"
              className="scroll-to-bottom"
              data-count={cue.count !== null || undefined}
              aria-label={cue.label}
              onClick={jumpToLatest}
            >
              <Icon name="arrowDown" size={16} />
              {cue.count !== null && <span className="scroll-to-bottom-count">{cue.count}</span>}
              {cue.dot && <span className="scroll-to-bottom-dot" aria-hidden="true" />}
              {cue.pendingText !== null && <span className="sr-only">{cue.pendingText}</span>}
            </button>
          </div>
        )}
      </div>
    </ThreadContext.Provider>
  )
}
