import * as Collapsible from '@radix-ui/react-collapsible'
import { memo, useState } from 'react'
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

function StepRowView({ step }: { step: RunStep }) {
  const t = useT()
  const face = presentStep(step)
  const hasDetail = step.input !== null || step.output !== null
  return (
    <Collapsible.Root asChild>
      <li className="step" data-status={step.status}>
        <Collapsible.Trigger className="step-row" disabled={!hasDetail}>
          <Icon name={face.icon} size={14} />
          <span className="step-title">{face.label}</span>
          {hasDetail && <Icon name="chevronDown" size={12} />}
        </Collapsible.Trigger>
        <Collapsible.Content className="step-detail">
          {step.input !== null && <CodeBlock label={t('chat.draft.arguments')} text={step.input} />}
          {step.output !== null && <CodeBlock label={t('chat.work.result')} text={step.output} />}
        </Collapsible.Content>
      </li>
    </Collapsible.Root>
  )
}

const StepRow = memo(
  StepRowView,
  ({ step: a }, { step: b }) =>
    a.id === b.id &&
    a.tool === b.tool &&
    a.status === b.status &&
    a.title === b.title &&
    a.input === b.input &&
    a.output === b.output,
)

export function WorkBody({ work, now }: { work: Work; now: number }) {
  const t = useT()
  const steps = visibleSteps(work)
  return (
    <>
      {steps.length > 0 && (
        <ul className="step-list" aria-label={t('chat.work.steps')}>
          {steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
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
  const [expanded, setExpanded] = useState(false)
  const steps = visibleSteps(work)
  const hasBody = steps.length > 0 || work.subagents.length > 0
  const label = workLabel(work, now)
  const liveStep = live && !expanded && !work.status ? traceLiveStep(work) : null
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
    <Collapsible.Root asChild open={expanded} onOpenChange={setExpanded}>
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
            <WorkBody work={work} now={now} />
          </div>
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
