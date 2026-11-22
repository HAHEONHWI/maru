import type { Summary } from './connection'

export function ProblemDetail({ summary }: { summary: Summary }) {
  if (!summary.action && !summary.detail) return null
  return (
    <div className="problem-detail">
      {summary.action && <p>{summary.action}</p>}
      {summary.detail && <code className="problem-cause">{summary.detail}</code>}
    </div>
  )
}
