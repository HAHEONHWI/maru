import type { AvatarId, ResolvedAgentAppearance } from '../../shared/agent-appearance'
import { useResolvedAppearance } from './agentAppearance'
import { CharacterAvatarIcon } from './avatars'
import { useT } from '../i18n'

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
type AvatarVariant = 'character' | 'animated-character'

export function Avatar({
  appearance,
  size,
  variant,
}: {
  appearance: ResolvedAgentAppearance
  size: AvatarSize
  variant?: AvatarVariant
}) {
  return (
    <span className="avatar" data-size={size} data-glyph="icon" aria-hidden="true">
      <CharacterAvatarIcon
        id={appearance.avatarId}
        colorSlot={appearance.colorSlot}
        animated={variant === 'animated-character'}
      />
    </span>
  )
}

export function AgentAvatar({
  id,
  name,
  size,
  variant,
}: {
  id: string
  name: string
  size: AvatarSize
  variant?: AvatarVariant
}) {
  const appearance = useResolvedAppearance(id, name)
  return <Avatar appearance={appearance} size={size} variant={variant} />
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
