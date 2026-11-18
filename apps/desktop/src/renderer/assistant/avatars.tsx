import { avatarColor, type AvatarId } from '../../shared/agent-appearance'
import { AVATAR_SHAPES } from './avatarShapes'

export function AgentAvatarIcon({
  id,
  colorSlot,
  title,
}: {
  id: AvatarId
  colorSlot: number
  title?: string
}) {
  const shape = AVATAR_SHAPES[id]
  const color = avatarColor(colorSlot)
  return (
    <svg
      viewBox="0 0 100 100"
      className="avatar-icon"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      <path data-part="body" d={shape.body} fill={color.body} />
      {shape.eyes.map((eye) => (
        <ellipse key={`${String(eye.cx)}`} data-part="eye" {...eye} fill={color.eye} />
      ))}
      {shape.highlights.map((spot) => (
        <circle key={`${String(spot.cx)}`} data-part="highlight" {...spot} fill="#FFFFFF" />
      ))}
    </svg>
  )
}
