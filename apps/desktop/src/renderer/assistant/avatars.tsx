import { useId } from 'react'
import { avatarColor, type AvatarId } from '../../shared/agent-appearance'
import { AVATAR_SHAPES } from './avatarShapes'
import { useAvatarGaze } from './useAvatarGaze'

export function CharacterAvatarIcon({
  id,
  colorSlot,
  animated,
}: {
  id: AvatarId
  colorSlot: number
  animated: boolean
}) {
  const shape = AVATAR_SHAPES[id]
  const { body: surface, eye, lightEyes } = avatarColor(colorSlot)
  const lowerEdge = `oklch(from ${surface} calc(l - 0.06) c h)`
  const reflection = `oklch(from ${surface} calc(l + 0.08) calc(c * 0.9) h)`
  const gradientId = useId()
  const gazeRef = useAvatarGaze(animated)
  const body = `${gradientId}-body`
  const gloss = `${gradientId}-gloss`
  const rim = `${gradientId}-rim`
  const reflectedLight = `${gradientId}-reflected-light`
  const volume = `${gradientId}-volume`
  const eyes = `${gradientId}-eyes`
  const silhouette = `${gradientId}-silhouette`

  return (
    <svg
      ref={gazeRef}
      viewBox="0 0 100 100"
      className="avatar-icon avatar-character"
      data-animated={animated ? '' : undefined}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={silhouette}>
          <path d={shape.body} />
        </clipPath>
        <radialGradient id={body} cx="49%" cy="41%" r="72%" fx="48%" fy="29%">
          <stop stopColor={reflection} />
          <stop offset=".46" stopColor={`oklch(from ${surface} calc(l + 0.035) c h)`} />
          <stop offset=".68" stopColor={surface} />
          <stop offset="1" stopColor={lowerEdge} />
        </radialGradient>
        <radialGradient id={gloss} cx="35%" cy="22%" r="25%">
          <stop stopColor="white" stopOpacity=".56" />
          <stop offset=".27" stopColor="white" stopOpacity=".30" />
          <stop offset=".61" stopColor="white" stopOpacity=".09" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={reflectedLight} cx="81%" cy="93%" r="38%">
          <stop stopColor={reflection} stopOpacity=".57" />
          <stop offset=".52" stopColor={reflection} stopOpacity=".28" />
          <stop offset="1" stopColor={reflection} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rim} x1=".16" x2=".86" y1="0" y2="1">
          <stop stopColor="white" stopOpacity=".46" />
          <stop offset=".44" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor={reflection} stopOpacity=".24" />
        </linearGradient>
        <filter id={volume} colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="4.4" result="softMask" />
          <feOffset in="softMask" dx="-2" dy="-5" result="litMask" />
          <feComposite in="SourceAlpha" in2="litMask" operator="out" result="shadeMask" />
          <feFlood floodColor={lowerEdge} floodOpacity=".56" result="shadeColor" />
          <feComposite in="shadeColor" in2="shadeMask" operator="in" result="volumeShade" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="volumeShade" />
          </feMerge>
        </filter>
        <radialGradient id={eyes} cx="62%" cy="21%" r="85%">
          <stop stopColor={lightEyes ? eye : '#79543a'} />
          <stop offset=".42" stopColor={lightEyes ? '#F0EEF5' : '#473023'} />
          <stop offset="1" stopColor={lightEyes ? '#C6C3D0' : '#30221b'} />
        </radialGradient>
      </defs>
      <g className="avatar-character-body">
        <g className="avatar-character-shadow">
          <path d={shape.body} fill={`url(#${body})`} filter={`url(#${volume})`} />
        </g>
        <path d={shape.body} fill={`url(#${reflectedLight})`} />
        <path d={shape.body} fill={`url(#${gloss})`} stroke={`url(#${rim})`} strokeWidth=".7" />
        <g clipPath={`url(#${silhouette})`}>
          <g className="avatar-character-gaze">
            <g className="avatar-character-idle-glance">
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
