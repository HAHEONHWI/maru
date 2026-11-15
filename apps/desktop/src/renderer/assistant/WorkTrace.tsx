import { useNow } from './context'
import type { Work } from './timeline'
import { groupSteps, subagentGroupLabel, workLabel } from './work'

export function WorkTrace({ work }: { work: Work }) {
  const now = useNow(work.state === 'running', 1000)
  return (
    <section className="work" data-state={work.state}>
      <p className="work-header">{workLabel(work, now)}</p>
      <ul className="work-steps">
        {groupSteps(work).map((group) => (
          <li key={group.key} data-status={group.status}>
            {group.label}
          </li>
        ))}
      </ul>
      {work.subagents.length > 0 && (
        <ul className="work-subagents" aria-label={subagentGroupLabel(work.subagents)}>
          {work.subagents.map((subagent) => (
            <li key={subagent.sessionKey} data-state={subagent.state}>
              {subagent.label}
              {subagent.activity && ` · ${subagent.activity}`}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
