import {
  lazy,
  Suspense,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import type { Run } from '../../shared/assistant'
import { BriefingCard, BriefingQuietLine } from './BriefingCard'
import type { BriefingFeedItem } from './briefingFeed'
import { Bubble } from './MessageBubble'
import { SystemEvent } from './SystemEvent'
import { ThreadContext, type MessageActions, type ThreadServices } from './thread-context'
import type { TimelineItem } from './timeline'
import { WorkTrace } from './WorkTrace'

export type ThreadItem = TimelineItem | BriefingFeedItem

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

const STICK_THRESHOLD_PX = 96

function StreamingRun({ run }: { run: Run }) {
  return (
    <div className="message" data-role="assistant">
      <p className="run-progress">
        <span className="spinner" aria-hidden="true" />
        {run.progress ?? 'Thinking…'}
      </p>
      {run.draft && (
        <div className="bubble" data-streaming="true">
          <Suspense fallback={<p className="plain-text">{run.draft}</p>}>
            <Markdown text={run.draft} />
          </Suspense>
        </div>
      )}
    </div>
  )
}

function Item({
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
      return <SystemEvent event={item.event} />
    case 'bubble':
      return (
        <Bubble
          message={item.message}
          delivery={item.delivery}
          active={active}
          onActivate={() => onActivate(item.message.id)}
        />
      )
    case 'work':
      return <WorkTrace work={item.work} />
    case 'streaming-run':
      return <StreamingRun run={item.run} />
    case 'briefing-card':
      return <BriefingCard run={item.run} />
    case 'quiet-line':
      return <BriefingQuietLine run={item.run} />
  }
}

/** Changes whenever the bottom of the thread grows, so the view can follow it. */
function tailSignature(items: ThreadItem[]): string {
  const last = items.at(-1)
  const work = items.findLast((item) => item.kind === 'work')
  const draft = last?.kind === 'streaming-run' ? last.run.draft.length : 0
  const steps = work?.kind === 'work' ? work.work.steps.length + work.work.subagents.length : 0
  const card =
    last?.kind === 'briefing-card' || last?.kind === 'quiet-line'
      ? (last.run.output?.text.length ?? 0)
      : 0
  return `${last?.key}:${draft}:${steps}:${card}`
}

function focusableId(item: ThreadItem): string | null {
  if (item.kind === 'bubble') return item.message.id
  if (item.kind === 'briefing-card') return item.run.id
  return null
}

const FLASH_MS = 1600

function messageElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]'))
}

/** Mount one Thread per session (keyed by session) once its transcript is ready. */
export function Thread({
  items,
  label,
  actions = null,
}: {
  items: ThreadItem[]
  label: string
  actions?: MessageActions | null
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const tail = tailSignature(items)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const ids = useMemo(
    () =>
      items.flatMap((item) => {
        const id = focusableId(item)
        return id ? [id] : []
      }),
    [items],
  )
  // The last message holds the tab stop until another one takes focus.
  const tabStop = activeId && ids.includes(activeId) ? activeId : (ids.at(-1) ?? null)

  const services = useMemo<ThreadServices>(() => {
    const known = new Set(ids)
    return {
      actions,
      has: (id) => known.has(id),
      announce: setAnnouncement,
      jumpTo(id) {
        const element = scroller.current?.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(id)}"]`,
        )
        if (!element) {
          setAnnouncement('The quoted message is not in the loaded history.')
          return
        }
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        element.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
        setActiveId(id)
        element.focus({ preventScroll: true })
        element.dataset.flash = 'true'
        window.setTimeout(() => delete element.dataset.flash, FLASH_MS)
      },
    }
  }, [actions, ids])

  /** Up and Down move between messages, Home and End jump to the first and last. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (!target.dataset.messageId || event.altKey || event.ctrlKey || event.metaKey) return
    const all = messageElements(event.currentTarget)
    const at = all.indexOf(target)
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = all[at + 1]
    else if (event.key === 'ArrowUp') next = all[at - 1]
    else if (event.key === 'Home') next = all[0]
    else if (event.key === 'End') next = all.at(-1)
    else return
    event.preventDefault()
    if (!next) return
    setActiveId(next.dataset.messageId ?? null)
    next.focus()
    next.scrollIntoView?.({ block: 'nearest' })
  }

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const divider = element.querySelector<HTMLElement>('[data-divider="new"]')
    if (divider) element.scrollTop = Math.max(0, divider.offsetTop - element.clientHeight / 3)
    else element.scrollTop = element.scrollHeight
    stickToBottom.current = !divider
  }, [])

  useLayoutEffect(() => {
    const element = scroller.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [tail])

  const onScroll = () => {
    const element = scroller.current
    if (!element) return
    stickToBottom.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < STICK_THRESHOLD_PX
  }

  return (
    <ThreadContext.Provider value={services}>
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
          {items.map((item) => (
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
    </ThreadContext.Provider>
  )
}
