import * as Collapsible from '@radix-ui/react-collapsible'
import { lazy, Suspense, useState } from 'react'
import { AttachmentList } from './Attachments'
import type { BriefingRun } from './briefingFeed'
import { Icon } from './icons'
import { formatFullDate } from './thread-context'
import { formatTime, type Work } from './timeline'
import { Hint } from './ui'
import { WorkTrace } from './WorkTrace'

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

function cardWork(run: BriefingRun): Work | null {
  const steps = run.steps ?? []
  const first = steps[0]
  if (!first) return null
  return {
    state: run.error ? 'error' : 'done',
    startedAt: first.startedAt,
    endedAt: steps.reduce((end, step) => Math.max(end, step.endedAt ?? step.startedAt), 0),
    steps,
    subagents: [],
  }
}

/** One routine run in the bot's conversation: time, routine name, and the bot's output. */
export function BriefingCard({ run }: { run: BriefingRun }) {
  const [open, setOpen] = useState(true)
  const { output } = run
  const full = formatFullDate(run.at)
  const work = cardWork(run)

  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <article
        className="briefing-card"
        data-message-id={run.id}
        data-state={run.error ? 'error' : undefined}
        aria-label={`${run.routineName}${run.error ? ' failed' : ''}, ${full}`}
        // Focusable so ArrowUp/Down in the thread can land on a card like a message.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- matches MessageBubble articles
        tabIndex={0}
      >
        <header className="briefing-card-head">
          <Collapsible.Trigger
            className="briefing-card-toggle"
            aria-label={open ? `Collapse ${run.routineName}` : `Expand ${run.routineName}`}
          >
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
          </Collapsible.Trigger>
          <Hint label={full}>
            <time className="briefing-card-time" dateTime={new Date(run.at).toISOString()}>
              {formatTime(run.at)}
            </time>
          </Hint>
          <span className="briefing-card-routine">{run.routineName}</span>
          {run.error && <span className="briefing-card-failed">Failed</span>}
        </header>
        <Collapsible.Content className="briefing-card-body">
          {work && <WorkTrace work={work} />}
          {run.error ? (
            <p className="briefing-card-error">{output.text || 'The routine run failed.'}</p>
          ) : (
            <Suspense fallback={<p className="plain-text">{output.text}</p>}>
              <Markdown text={output.text} />
            </Suspense>
          )}
          {output.attachments.length > 0 && (
            <AttachmentList attachments={output.attachments} label="Attachments" />
          )}
        </Collapsible.Content>
      </article>
    </Collapsible.Root>
  )
}
