import type { AvatarId, ResolvedAgentAppearance } from '../../shared/agent-appearance'
import type { AgentStatus } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatarIcon } from './avatars'
import { STATUS_LABELS } from './format'

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export function Avatar({
  appearance,
  size,
}: {
  appearance: ResolvedAgentAppearance
  size: AvatarSize
}) {
  return (
    <span
      className="avatar"
      data-size={size}
      data-glyph="icon"
      style={{ background: `var(--avatar-${appearance.colorSlot})` }}
      aria-hidden="true"
    >
      <AgentAvatarIcon id={appearance.avatarId} />
    </span>
  )
}

export function AgentAvatar({
  id,
  name,
  size,
}: {
  id: string
  name: string
  size: AvatarSize
  /** @deprecated Gateway emoji is no longer shown; kept so call sites can migrate gradually. */
  emoji?: string | null
}) {
  const appearance = useResolvedAppearance(id, name)
  return <Avatar appearance={appearance} size={size} />
}

export function AvatarPreview({
  avatarId,
  colorSlot,
  size,
}: {
  avatarId: AvatarId
  colorSlot: number
  size: AvatarSize
}) {
  return <Avatar appearance={{ avatarId, colorSlot, displayName: '' }} size={size} />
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
