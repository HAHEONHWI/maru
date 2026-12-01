import { useId } from 'react'
import { avatarColor, type AvatarId } from '../../shared/agent-appearance'
import { AVATAR_SHAPES } from './avatarShapes'
import { useAvatarGaze } from './useAvatarGaze'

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
  const surface = colorSlot === 1 ? '#55c9f0' : `color-mix(in srgb, ${paletteColor}, white 21%)`
  const lowerEdge = colorSlot === 1 ? '#2296d3' : `color-mix(in srgb, ${paletteColor}, white 9%)`
  const gradientId = useId()
  const gazeRef = useAvatarGaze()
  const body = `${gradientId}-body`
  const gloss = `${gradientId}-gloss`
  const rim = `${gradientId}-rim`
  const eyes = `${gradientId}-eyes`
  const silhouette = `${gradientId}-silhouette`

  return (
    <svg
      ref={gazeRef}
      viewBox="0 0 100 100"
      className="avatar-icon avatar-character"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={silhouette}>
          <path d={shape.body} />
        </clipPath>
        <radialGradient id={body} cx="46%" cy="37%" r="67%" fx="47%" fy="27%">
          <stop stopColor={`color-mix(in srgb, ${surface}, white 31%)`} />
          <stop offset=".46" stopColor={`color-mix(in srgb, ${surface}, white 16%)`} />
          <stop offset=".68" stopColor={surface} />
          <stop offset="1" stopColor={lowerEdge} />
        </radialGradient>
        <radialGradient id={gloss} cx="65%" cy="15%" r="38%">
          <stop stopColor="white" stopOpacity=".48" />
          <stop offset=".45" stopColor="white" stopOpacity=".15" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rim} x1="0" x2=".84" y1="0" y2="1">
          <stop stopColor="white" stopOpacity=".54" />
          <stop offset=".44" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor="white" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id={eyes} cx="62%" cy="21%" r="85%">
          <stop stopColor="#644631" />
          <stop offset=".42" stopColor="#382820" />
          <stop offset="1" stopColor="#211a16" />
        </radialGradient>
      </defs>
      <g className="avatar-character-body">
        <path className="avatar-character-shadow" d={shape.body} fill={`url(#${body})`} />
        <path d={shape.body} fill={`url(#${gloss})`} stroke={`url(#${rim})`} strokeWidth=".7" />
        <g clipPath={`url(#${silhouette})`}>
          <g
            className="avatar-character-cheeks"
            fill="none"
            stroke="#fff6ed"
            strokeLinecap="round"
            strokeWidth="2.55"
          >
            {shape.eyes.map(({ cx, cy, rx, ry }) => {
              const side = cx < 50 ? -1 : 1
              return (
                <path
                  key={cx}
                  d="M -4 1.6 l 3 -3.4 M 1.5 1.6 l 3 -3.4"
                  transform={`translate(${cx + side * rx * 3.25} ${cy + ry * 1.68})`}
                />
              )
            })}
          </g>
          <g className="avatar-character-gaze">
            <g className="avatar-character-idle-glance">
              {shape.eyes.map(({ cx, cy, rx, ry }) => (
                <g key={cx} transform={`translate(${cx} ${cy + 1}) rotate(14)`}>
                  <g className="avatar-character-eye">
                    <ellipse rx={rx * 1.34} ry={ry * 1.46} fill={`url(#${eyes})`} />
                    <circle cx={rx * 0.54} cy={-ry * 0.83} r={rx * 0.45} fill="white" />
                  </g>
                </g>
              ))}
            </g>
          </g>
        </g>
      </g>
    </svg>
  )
}
