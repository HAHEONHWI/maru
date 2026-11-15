import { useLayoutEffect, useRef, useState } from 'react'
import type { AttachmentInfo, Message, Run } from '../../shared/assistant'
import { formatBytes } from './format'
import { Icon } from './icons'
import { Markdown } from './Markdown'
import { formatTime, type Delivery, type TimelineItem } from './timeline'
import { WorkTrace } from './WorkTrace'

const STICK_THRESHOLD_PX = 96

function AttachmentChips({ attachments }: { attachments: AttachmentInfo[] }) {
  if (!attachments.length) return null
  return (
    <ul className="attachment-list" aria-label="Attachments">
      {attachments.map((attachment, index) => (
        <li key={`${attachment.name}-${index}`} className="attachment-chip">
          <Icon name={attachment.mimeType.startsWith('image/') ? 'image' : 'file'} size={14} />
          <span className="attachment-name">{attachment.name}</span>
          <span className="attachment-size">{formatBytes(attachment.size)}</span>
        </li>
      ))}
    </ul>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }
  return (
    <button
      type="button"
      className="icon-button"
      data-size="sm"
      aria-label={copied ? 'Copied' : 'Copy message'}
      title={copied ? 'Copied' : 'Copy'}
      onClick={copy}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
    </button>
  )
}

function Bubble({ message, delivery }: { message: Message; delivery: Delivery }) {
  const role = message.role === 'user' ? 'user' : 'assistant'
  return (
    <div
      className="message"
      data-role={role}
      data-delivery={delivery.state}
      data-error={message.error || undefined}
    >
      <div className="bubble">
        {role === 'user' ? (
          <p className="plain-text">{message.text}</p>
        ) : (
          <Markdown text={message.text} />
        )}
        <AttachmentChips attachments={message.attachments} />
      </div>
      <div className="message-actions">
        {delivery.state === 'failed' ? (
          <span className="message-note" role="status">
            Not sent: {delivery.error}
          </span>
        ) : delivery.state === 'sending' ? (
          <span className="message-note">Sending…</span>
        ) : (
          <>
            <time className="message-time" dateTime={new Date(message.timestamp).toISOString()}>
              {formatTime(message.timestamp)}
            </time>
            <CopyButton text={message.text} />
          </>
        )}
      </div>
    </div>
  )
}

function StreamingRun({ run }: { run: Run }) {
  return (
    <div className="message" data-role="assistant" aria-live="polite">
      <p className="run-progress">
        <span className="spinner" aria-hidden="true" />
        {run.progress ?? 'Thinking…'}
      </p>
      {run.draft && (
        <div className="bubble" data-streaming="true">
          <Markdown text={run.draft} />
        </div>
      )}
    </div>
  )
}

function Item({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case 'day-stamp':
      return <div className="day-stamp">{item.label}</div>
    case 'new-divider':
      return (
        <div className="new-divider" role="separator" aria-label="New messages" data-divider="new">
          <span>New</span>
        </div>
      )
    case 'system-line':
      return <p className="system-line">{item.message.text}</p>
    case 'bubble':
      return <Bubble message={item.message} delivery={item.delivery} />
    case 'work':
      return <WorkTrace work={item.work} />
    case 'streaming-run':
      return <StreamingRun run={item.run} />
  }
}

/** Changes whenever the bottom of the thread grows, so the view can follow it. */
function tailSignature(items: TimelineItem[]): string {
  const last = items.at(-1)
  const work = items.findLast((item) => item.kind === 'work')
  const draft = last?.kind === 'streaming-run' ? last.run.draft.length : 0
  const steps = work?.kind === 'work' ? work.work.steps.length + work.work.subagents.length : 0
  return `${last?.key}:${draft}:${steps}`
}

/** Mount one Thread per session (keyed by session) once its transcript is ready. */
export function Thread({ items }: { items: TimelineItem[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const tail = tailSignature(items)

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
    <div className="thread-scroll" ref={scroller} onScroll={onScroll}>
      <div className="thread" role="log" aria-label="Conversation">
        {items.map((item) => (
          <Item key={item.key} item={item} />
        ))}
      </div>
    </div>
  )
}
