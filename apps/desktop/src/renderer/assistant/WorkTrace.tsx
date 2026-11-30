import * as Collapsible from '@radix-ui/react-collapsible'
import { lazy, memo, Suspense, useState } from 'react'
import type { RunStep } from '../../shared/assistant'
import { useLayoutEffect, useRef } from 'react'
import { useAssistant, useNow } from './context'
import { Icon } from './icons'
import { presentStep } from './stepLabel'
import { StatusMark, SubagentList } from './Subagents'
import type { Work } from './timeline'
import {
  subagentGroupLabel,
  traceLiveStep,
  visibleSteps,
  workLabel,
  type LiveStepSummary,
} from './work'
import { useT } from '../i18n'

const Markdown = lazy(() => import('./Markdown').then((module) => ({ default: module.Markdown })))

const STEP_STATUS_LABEL = {
  running: 'chat.step.statusRunning',
  done: 'chat.step.statusDone',
  error: 'chat.step.statusError',
} as const

function LiveSubagentButton({
  liveStep,
  sessionKey,
}: {
  liveStep: LiveStepSummary
  sessionKey: string
}) {
  const { store } = useAssistant()
  return (
    <button
      type="button"
      className="work-live-step"
      data-testid="work-live-step"
      onClick={() => store.dispatch({ type: 'select-subagent', sessionKey })}
    >
      <Icon name={liveStep.icon} size={14} />
      <span className="step-title">{liveStep.label}</span>
      <span className="work-live-detail" hidden={!liveStep.detail}>
        {liveStep.detail ?? ''}
      </span>
      <StatusMark status="running" />
    </button>
  )
}

function LiveStepLine({ liveStep, status }: { liveStep: LiveStepSummary | null; status?: string }) {
  const t = useT()
  const thinking = liveStep === null && !status
  return (
    <div
      className={thinking ? 'work-live-step work-live-thinking' : 'work-live-step'}
      data-testid={thinking ? 'work-live-thinking' : 'work-live-step'}
      data-status={liveStep ? 'running' : undefined}
    >
      {liveStep ? <Icon name={liveStep.icon} size={14} /> : <span hidden />}
      <span className="step-title">
        {liveStep ? liveStep.label : (status ?? t('chat.thread.thinking'))}
      </span>
      {liveStep && <span className="sr-only">{t('chat.step.statusRunning')}</span>}
      <span className="work-live-detail" hidden={!liveStep?.detail}>
        {liveStep?.detail ?? ''}
      </span>
      <StatusMark status="running" />
    </div>
  )
}

function CodeBlock({ label, text }: { label: string; text: string }) {
  return (
    <figure className="code-block">
      <figcaption className="code-block-label">{label}</figcaption>
      <pre>
        <code>{text}</code>
      </pre>
    </figure>
  )
}

function StepRowView({
  step,
  onExpand,
}: {
  step: RunStep
  onExpand?: (header: HTMLButtonElement) => void
}) {
  const t = useT()
  const header = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const face = presentStep(step)
  const hasDetail = step.input !== null || step.output !== null
  return (
    <Collapsible.Root
      asChild
      open={expanded}
      onOpenChange={(next) => {
        if (next && header.current) onExpand?.(header.current)
        setExpanded(next)
      }}
    >
      <li className="step" data-status={step.status}>
        <Collapsible.Trigger
          ref={header}
          className="step-row"
          disabled={!hasDetail}
          aria-description={t(STEP_STATUS_LABEL[step.status])}
        >
          <Icon name={face.icon} size={14} />
          <span className="step-title">{face.label}</span>
          {hasDetail && <Icon name="chevronDown" size={12} />}
        </Collapsible.Trigger>
        <Collapsible.Content className="step-detail" inert={!expanded}>
          <div className="step-detail-content">
            {step.input !== null && (
              <CodeBlock label={t('chat.draft.arguments')} text={step.input} />
            )}
            {step.output !== null && <CodeBlock label={t('chat.work.result')} text={step.output} />}
          </div>
        </Collapsible.Content>
      </li>
    </Collapsible.Root>
  )
}

const StepRow = memo(
  StepRowView,
  ({ step: a, onExpand: expandA }, { step: b, onExpand: expandB }) =>
    expandA === expandB &&
    a.id === b.id &&
    a.tool === b.tool &&
    a.status === b.status &&
    a.title === b.title &&
    a.input === b.input &&
    a.output === b.output,
)

export function WorkBody({
  work,
  now,
  onExpand,
}: {
  work: Work
  now: number
  onExpand?: (header: HTMLButtonElement) => void
}) {
  const t = useT()
  const rows = [
    ...visibleSteps(work).map((step) => ({
      kind: 'step' as const,
      id: step.id,
      at: step.startedAt,
      seq: step.seq,
      step,
    })),
    ...(work.progressNotes ?? []).map((note) => ({ kind: 'report' as const, ...note })),
  ]
  if (work.progressNotes?.length) {
    rows.sort(
      (a, b) =>
        a.at - b.at || (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER),
    )
  }
  return (
    <>
      {rows.length > 0 && (
        <ul className="step-list" aria-label={t('chat.work.steps')}>
          {rows.map((row) =>
            row.kind === 'step' ? (
              <StepRow key={row.id} step={row.step} onExpand={onExpand} />
            ) : (
              <li key={row.id} className="work-report">
                <Suspense fallback={<p className="plain-text">{row.text}</p>}>
                  <Markdown text={row.text} breaks />
                </Suspense>
              </li>
            ),
          )}
        </ul>
      )}
      {work.subagents.length > 0 && (
        <div className="subagent-group">
          <p className="subagent-group-title">
            <Icon name="subagents" size={14} />
            {subagentGroupLabel(work.subagents)}
          </p>
          <SubagentList
            subagents={work.subagents}
            now={now}
            label={t('chat.work.subagentsLabel')}
          />
        </div>
      )}
    </>
  )
}

export function WorkTrace({
  work,
  workKey,
  onExpand,
}: {
  work: Work
  workKey?: string
  onExpand?: (header: HTMLButtonElement) => void
}) {
  const header = useRef<HTMLButtonElement>(null)
  const wasExpanded = useRef<boolean | undefined>(undefined)
  const openedFromClick = useRef(false)
  const t = useT()
  const running = work.state === 'running'
  const live = running || work.subagents.some((subagent) => subagent.state === 'running')
  const now = useNow(live, 1000)
  const [override, setOverride] = useState<{ live: boolean; expanded: boolean } | null>(null)
  if (override && override.live !== live) setOverride(null)
  const steps = visibleSteps(work)
  const hasBody = steps.length > 0 || work.subagents.length > 0 || !!work.progressNotes?.length
  const expanded = hasBody && (override?.live === live ? override.expanded : live)
  const label = workLabel(work, now)
  const liveStep =
    live && !expanded && (!work.status || work.progressNotes?.length) ? traceLiveStep(work) : null
  const showLive = live && !expanded
  const subagentKey = liveStep?.subagentSessionKey ?? null
  useLayoutEffect(() => {
    if (expanded && wasExpanded.current === false && !openedFromClick.current && header.current) {
      onExpand?.(header.current)
    }
    wasExpanded.current = expanded
    openedFromClick.current = false
  }, [expanded, onExpand])
  return (
    <Collapsible.Root
      asChild
      open={expanded}
      onOpenChange={(expanded) => setOverride({ live, expanded })}
    >
      <section className="work" data-run={work.state}>
        <Collapsible.Trigger
          ref={header}
          className="work-toggle"
          data-work-key={workKey}
          onClick={(event) => {
            if (expanded) return
            openedFromClick.current = true
            onExpand?.(event.currentTarget)
          }}
          disabled={!hasBody}
          aria-label={running ? t('chat.thread.working') : label}
        >
          <span aria-hidden="true">{label}</span>
          {hasBody && <Icon name="chevronRight" size={14} />}
        </Collapsible.Trigger>
        {showLive && subagentKey && liveStep ? (
          <LiveSubagentButton liveStep={liveStep} sessionKey={subagentKey} />
        ) : null}
        {showLive && !subagentKey ? (
          <LiveStepLine liveStep={liveStep} status={work.status} />
        ) : null}
        <Collapsible.Content className="work-body" inert={!expanded}>
          <div className="work-body-content">
            <WorkBody work={work} now={now} onExpand={onExpand} />
          </div>
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
