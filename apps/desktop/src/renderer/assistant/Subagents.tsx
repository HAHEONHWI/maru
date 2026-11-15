import type { RunState, Subagent } from '../../shared/assistant'
import { useAssistant } from './context'
import { RUN_STATE_LABELS } from './format'
import { Icon } from './icons'
import { subagentColor, subagentElapsed } from './work'

export function StatusMark({ status }: { status: RunState }) {
  return (
    <span
      className="status-mark"
      data-status={status}
      role="img"
      aria-label={RUN_STATE_LABELS[status]}
    >
      {status === 'running' ? (
        <span className="spinner" />
      ) : (
        <Icon name={status === 'done' ? 'check' : 'alert'} size={14} />
      )}
    </span>
  )
}

export function SubagentDot({ sessionKey }: { sessionKey: string }) {
  return (
    <span
      className="subagent-dot"
      style={{ background: subagentColor(sessionKey) }}
      aria-hidden="true"
    />
  )
}

function activityLine(subagent: Subagent): string {
  if (subagent.activity) return subagent.activity
  return subagent.state === 'running' ? 'Working…' : RUN_STATE_LABELS[subagent.state]
}

function SubagentRow({ subagent, now }: { subagent: Subagent; now: number }) {
  const { store } = useAssistant()
  const meta = [subagent.model, subagentElapsed(subagent, now)].filter(Boolean).join(' · ')
  return (
    <li>
      <button
        type="button"
        className="subagent-row"
        onClick={() => store.dispatch({ type: 'select-subagent', sessionKey: subagent.sessionKey })}
      >
        <SubagentDot sessionKey={subagent.sessionKey} />
        <span className="subagent-row-text">
          <span className="subagent-row-label">{subagent.label}</span>
          <span className="subagent-row-activity">{activityLine(subagent)}</span>
        </span>
        <span className="subagent-row-meta" aria-hidden="true">
          {meta}
        </span>
        <StatusMark status={subagent.state} />
      </button>
    </li>
  )
}

/** One button per subagent; each opens that subagent in the rail's Subagents tab. */
export function SubagentList({
  subagents,
  now,
  label,
}: {
  subagents: Subagent[]
  now: number
  label: string
}) {
  return (
    <ul className="subagent-list" aria-label={label}>
      {subagents.map((subagent) => (
        <SubagentRow key={subagent.sessionKey} subagent={subagent} now={now} />
      ))}
    </ul>
  )
}
