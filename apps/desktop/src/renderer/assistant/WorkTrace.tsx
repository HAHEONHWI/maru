import * as Collapsible from '@radix-ui/react-collapsible'
import { memo, useState } from 'react'
import type { RunStep } from '../../shared/assistant'
import { useNow } from './context'
import { Icon } from './icons'
import { StatusMark, SubagentList } from './Subagents'
import type { Work } from './timeline'
import { stepIcon, subagentGroupLabel, visibleSteps, workLabel } from './work'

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
  const hasDetail = step.input !== null || step.output !== null
  return (
    <Collapsible.Root asChild>
      <li className="step" data-status={step.status}>
        <Collapsible.Trigger className="step-row" disabled={!hasDetail}>
          <Icon name={stepIcon(step.tool)} size={14} />
          <span className="step-title">{step.title}</span>
          {hasDetail && <Icon name="chevronDown" size={12} />}
          <StatusMark status={step.status} />
        </Collapsible.Trigger>
        <Collapsible.Content className="step-detail">
          {step.input !== null && <CodeBlock label="Input" text={step.input} />}
          {step.output !== null && <CodeBlock label="Output" text={step.output} />}
        </Collapsible.Content>
      </li>
    </Collapsible.Root>
  )
}

/** Every streaming delta pushes the whole run, so unchanged steps skip rendering. */
const StepRow = memo(
  StepRowView,
  ({ step: a }, { step: b }) =>
    a.id === b.id &&
    a.status === b.status &&
    a.title === b.title &&
    a.input === b.input &&
    a.output === b.output,
)

/**
 * The "Working for 21s" trace for one run: open while it or a subagent it started still runs,
 * collapsed once all of them are done, unless the user toggled it. The ticking label stays out of the conversation's live region.
 */
export function WorkTrace({ work }: { work: Work }) {
  const running = work.state === 'running'
  const live = running || work.subagents.some((subagent) => subagent.state === 'running')
  const now = useNow(live, 1000)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const steps = visibleSteps(work)
  const hasBody = steps.length > 0 || work.subagents.length > 0
  const label = workLabel(work, now)
  return (
    <Collapsible.Root asChild open={toggled ?? live} onOpenChange={setToggled}>
      <section className="work" data-run={work.state}>
        <Collapsible.Trigger
          className="work-toggle"
          disabled={!hasBody}
          aria-label={running ? 'Working' : label}
        >
          <span aria-hidden="true">{label}</span>
          {hasBody && <Icon name="chevronRight" size={14} />}
        </Collapsible.Trigger>
        <Collapsible.Content className="work-body">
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
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
