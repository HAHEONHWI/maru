import type { AvatarId, ResolvedAgentAppearance } from '../../shared/agent-appearance'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatarIcon, AnimatedAgentAvatarIcon } from './avatars'
import { useT } from '../i18n'

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export function Avatar({
  appearance,
  size,
  animated = false,
}: {
  appearance: ResolvedAgentAppearance
  size: AvatarSize
  animated?: boolean
}) {
  return (
    <span className="avatar" data-size={size} data-glyph="icon" aria-hidden="true">
      {animated ? (
        <AnimatedAgentAvatarIcon id={appearance.avatarId} colorSlot={appearance.colorSlot} />
      ) : (
        <AgentAvatarIcon id={appearance.avatarId} colorSlot={appearance.colorSlot} />
      )}
    </span>
  )
}

export function AgentAvatar({ id, name, size }: { id: string; name: string; size: AvatarSize }) {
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

export function CountBadge({ count }: { count: number }) {
  const t = useT()
  if (count <= 0) return null
  return (
    <span className="count-badge" aria-label={t('sidebar.unreadCount', { count })}>
      {count > 99 ? '99+' : count}
    </span>
  )
}
