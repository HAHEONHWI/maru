import { useId } from 'react'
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

export function AnimatedAgentAvatarIcon({ id, colorSlot }: { id: AvatarId; colorSlot: number }) {
  const shape = AVATAR_SHAPES[id]
  const paletteColor = avatarColor(colorSlot).body
  const surface = colorSlot === 1 ? '#55c9f1' : `color-mix(in srgb, ${paletteColor}, white 21%)`
  const lowerEdge = colorSlot === 1 ? '#289fd8' : `color-mix(in srgb, ${surface}, white 14%)`
  const gradientId = useId()
  const body = `${gradientId}-body`
  const gloss = `${gradientId}-gloss`
  const rim = `${gradientId}-rim`
  const eyes = `${gradientId}-eyes`

  return (
    <svg viewBox="0 0 100 100" className="avatar-icon avatar-character" aria-hidden="true">
      <defs>
        <radialGradient id={body} cx="46%" cy="34%" r="76%" fx="39%" fy="26%">
          <stop stopColor={`color-mix(in srgb, ${surface}, white 52%)`} />
          <stop offset=".54" stopColor={`color-mix(in srgb, ${surface}, white 29%)`} />
          <stop offset=".76" stopColor={`color-mix(in srgb, ${surface}, white 18%)`} />
          <stop offset="1" stopColor={lowerEdge} />
        </radialGradient>
        <radialGradient id={gloss} cx="32%" cy="13%" r="48%">
          <stop stopColor="white" stopOpacity=".58" />
          <stop offset=".43" stopColor="white" stopOpacity=".17" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rim} x1="0" x2=".84" y1="0" y2="1">
          <stop stopColor="white" stopOpacity=".54" />
          <stop offset=".44" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor="white" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id={eyes} cx="63%" cy="19%" r="88%">
          <stop stopColor="#79583e" />
          <stop offset=".48" stopColor="#3c2b22" />
          <stop offset="1" stopColor="#201b18" />
        </radialGradient>
      </defs>
      <g className="avatar-character-body">
        <path className="avatar-character-shadow" d={shape.body} fill={`url(#${body})`} />
        <path d={shape.body} fill={`url(#${gloss})`} stroke={`url(#${rim})`} strokeWidth=".7" />
        <g className="avatar-character-gaze">
          {shape.eyes.map(({ cx, cy, rx, ry }) => (
            <g key={cx} transform={`translate(${cx} ${cy + 1}) rotate(9)`}>
              <g className="avatar-character-eye">
                <ellipse rx={rx * 1.26} ry={ry * 1.2} fill={`url(#${eyes})`} />
                <circle cx={rx * 0.45} cy={-ry * 0.58} r={rx * 0.41} fill="white" />
              </g>
            </g>
          ))}
        </g>
      </g>
    </svg>
  )
}
