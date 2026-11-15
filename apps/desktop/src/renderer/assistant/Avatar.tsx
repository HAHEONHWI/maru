import type { AgentStatus } from '../../shared/assistant'
import { STATUS_LABELS } from './format'

const TINT_COUNT = 8

function tintFor(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `var(--tint-${(hash % TINT_COUNT) + 1})`
}

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export function Avatar({
  id,
  name,
  emoji,
  size,
}: {
  id: string
  name: string
  emoji: string | null
  size: AvatarSize
}) {
  return (
    <span
      className="avatar"
      data-size={size}
      data-glyph={emoji ? 'emoji' : 'initial'}
      style={{ background: tintFor(id) }}
      aria-hidden="true"
    >
      {emoji ?? name.trim().charAt(0).toUpperCase()}
    </span>
  )
}

export function StatusDot({ status }: { status: AgentStatus }) {
  return <span className="status-dot" data-status={status} title={STATUS_LABELS[status]} />
}

export function CountBadge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null
  return (
    <span className="count-badge" aria-label={`${count} ${label}`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}
