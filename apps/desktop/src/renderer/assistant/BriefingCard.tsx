import { lazy, Suspense, useContext } from 'react'
import { AttachmentList } from './Attachments'
import type { BriefingRun } from './briefingFeed'
import { formatFullDate, ThreadContext } from './thread-context'
import { formatTime } from './timeline'
import { Hint, IconButton } from './ui'

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

/** One scheduled run in the Briefings feed: time, routine name, and the bot's output. */
export function BriefingCard({ run }: { run: BriefingRun }) {
  const { actions } = useContext(ThreadContext)
  const output = run.output
  const when = formatTime(run.at)
  const full = formatFullDate(run.at)

  return (
    <article
      className="briefing-card"
      data-message-id={run.id}
      aria-label={`${run.routineName}, ${full}`}
      // Focusable so ArrowUp/Down in the thread can land on a card like a message.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- matches MessageBubble articles
      tabIndex={0}
    >
      <header className="briefing-card-head">
        <Hint label={full}>
          <time className="briefing-card-time" dateTime={new Date(run.at).toISOString()}>
            {when}
          </time>
        </Hint>
        <span className="briefing-card-routine">{run.routineName}</span>
        {output && actions && (
          <span className="briefing-card-actions">
            <IconButton
              icon="reply"
              label="Ask about this briefing"
              size="sm"
              iconSize={14}
              onClick={() => actions.reply(output)}
            />
          </span>
        )}
      </header>
      {output && (
        <div className="briefing-card-body">
          <Suspense fallback={<p className="plain-text">{output.text}</p>}>
            <Markdown text={output.text} />
          </Suspense>
          {output.attachments.length > 0 && (
            <AttachmentList attachments={output.attachments} label="Attachments" />
          )}
        </div>
      )}
    </article>
  )
}

/** Collapsed quiet run: a muted one-line stand-in for NO_REPLY / empty output. */
export function BriefingQuietLine({ run }: { run: BriefingRun }) {
  const when = formatTime(run.at)
  return (
    <p
      className="briefing-quiet"
      data-message-id={run.id}
      aria-label={`${run.routineName}, ${when}: nothing new`}
    >
      <time dateTime={new Date(run.at).toISOString()}>{when}</time>
      <span className="briefing-quiet-sep" aria-hidden="true">
        ·
      </span>
      <span>{run.routineName}</span>
      <span className="briefing-quiet-sep" aria-hidden="true">
        ·
      </span>
      <span>Nothing new</span>
    </p>
  )
}
