import * as Collapsible from '@radix-ui/react-collapsible'
import { memo, useState } from 'react'
import type { RunStep } from '../../shared/assistant'
import { useAssistant, useNow } from './context'
import { Icon } from './icons'
import { presentStep } from './stepLabel'
import { SubagentList } from './Subagents'
import type { Work } from './timeline'
import {
  subagentGroupLabel,
  traceLiveStep,
  visibleSteps,
  workLabel,
  type LiveStepSummary,
} from './work'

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
      {liveStep.detail && <span className="work-live-detail">{liveStep.detail}</span>}
    </button>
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
          {step.input !== null && <CodeBlock label="Arguments" text={step.input} />}
          {step.output !== null && <CodeBlock label="Result" text={step.output} />}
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
  const steps = visibleSteps(work)
  return (
    <>
      {steps.length > 0 && (
        <ul className="step-list" aria-label="Steps">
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
          <SubagentList subagents={work.subagents} now={now} label="Subagents" />
        </div>
      )}
    </>
  )
}

export function WorkTrace({ work }: { work: Work }) {
  const running = work.state === 'running'
  const live = running || work.subagents.some((subagent) => subagent.state === 'running')
  const now = useNow(live, 1000)
  const [expanded, setExpanded] = useState(false)
  const steps = visibleSteps(work)
  const hasBody = steps.length > 0 || work.subagents.length > 0
  const label = workLabel(work, now)
  const liveStep = live && !expanded ? traceLiveStep(work) : null
  return (
    <Collapsible.Root asChild open={expanded} onOpenChange={setExpanded}>
      <section className="work" data-run={work.state}>
        <Collapsible.Trigger
          className="work-toggle"
          disabled={!hasBody}
          aria-label={running ? 'Working' : label}
        >
          <span aria-hidden="true">{label}</span>
          {hasBody && <Icon name="chevronRight" size={14} />}
        </Collapsible.Trigger>
        {liveStep?.subagentSessionKey ? (
          <LiveSubagentButton liveStep={liveStep} sessionKey={liveStep.subagentSessionKey} />
        ) : null}
        {liveStep && !liveStep.subagentSessionKey ? (
          <div className="work-live-step" data-testid="work-live-step">
            <Icon name={liveStep.icon} size={14} />
            <span className="step-title">{liveStep.label}</span>
            {liveStep.detail && <span className="work-live-detail">{liveStep.detail}</span>}
          </div>
        ) : null}
        {live && !expanded && !liveStep ? (
          <div className="work-live-step work-live-thinking" data-testid="work-live-thinking">
            <span className="step-title">Thinking</span>
          </div>
        ) : null}
        <Collapsible.Content className="work-body">
          <WorkBody work={work} now={now} />
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
