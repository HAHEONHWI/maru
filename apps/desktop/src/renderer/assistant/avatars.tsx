import type { ReactNode } from 'react'
import type { AvatarId } from '../../shared/agent-appearance'

const FACE = '#f3efe6'
const INK = '#2a2a2a'
const ACCENT = {
  soft: '#6ea8fe',
  violet: '#b18cff',
  green: '#4fd1a5',
  amber: '#f2b84b',
  rose: '#f47c9a',
  moss: '#8fd16a',
} as const

function Eyes() {
  return (
    <>
      <rect x="24" y="30" width="2.6" height="8" rx="1.3" fill={INK} />
      <rect x="37.4" y="30" width="2.6" height="8" rx="1.3" fill={INK} />
    </>
  )
}

function Blob({ children }: { children?: ReactNode }) {
  return (
    <g>
      <ellipse cx="32" cy="34" rx="17.5" ry="15.5" fill={FACE} />
      <Eyes />
      {children}
    </g>
  )
}

const ICONS: Record<AvatarId, ReactNode> = {
  plain: <Blob />,
  spects: (
    <Blob>
      <circle cx="25.3" cy="33.5" r="5.2" fill="none" stroke={INK} strokeWidth="1.6" />
      <circle cx="38.7" cy="33.5" r="5.2" fill="none" stroke={INK} strokeWidth="1.6" />
      <path d="M30.5 33.5h3" stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
    </Blob>
  ),
  sprout: (
    <Blob>
      <path d="M32 18c0-4 3.5-7 7-7-1.5 4-4 6.5-7 7z" fill={ACCENT.moss} />
      <path d="M32 18c0-4-3.5-7-7-7 1.5 4 4 6.5 7 7z" fill={ACCENT.green} />
    </Blob>
  ),
  beanie: (
    <g>
      <path d="M16 30c1-10 8-16 16-16s15 6 16 16" fill={ACCENT.soft} />
      <ellipse cx="32" cy="16" rx="3.2" ry="2.4" fill={ACCENT.amber} />
      <ellipse cx="32" cy="36" rx="17.5" ry="15.5" fill={FACE} />
      <Eyes />
    </g>
  ),
  bow: (
    <Blob>
      <path d="M24 16l8 4 8-4-3 7h-10z" fill={ACCENT.rose} />
      <circle cx="32" cy="20" r="2.2" fill={ACCENT.amber} />
    </Blob>
  ),
  antenna: (
    <Blob>
      <path d="M32 18v-8" stroke={INK} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="32" cy="8" r="3" fill={ACCENT.amber} />
    </Blob>
  ),
  flower: (
    <Blob>
      <g transform="translate(44 20)">
        <circle cx="0" cy="-4" r="2.4" fill={ACCENT.rose} />
        <circle cx="3.5" cy="-1" r="2.4" fill={ACCENT.violet} />
        <circle cx="2" cy="3.2" r="2.4" fill={ACCENT.soft} />
        <circle cx="-2" cy="3.2" r="2.4" fill={ACCENT.amber} />
        <circle cx="-3.5" cy="-1" r="2.4" fill={ACCENT.green} />
        <circle cx="0" cy="0" r="2" fill={ACCENT.amber} />
      </g>
    </Blob>
  ),
  spark: (
    <Blob>
      <path
        d="M18 26l1.4 2.8 2.8 1.4-2.8 1.4L18 34l-1.4-2.8L13.8 30l2.8-1.4z"
        fill={ACCENT.amber}
      />
      <path d="M46 26l1.2 2.4 2.4 1.2-2.4 1.2L46 34l-1.2-2.4L42.4 30l2.4-1.2z" fill={ACCENT.soft} />
    </Blob>
  ),
  phones: (
    <g>
      <path
        d="M14 28c0-10 8-16 18-16s18 6 18 16"
        fill="none"
        stroke={INK}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <rect x="11" y="28" width="6" height="12" rx="3" fill={ACCENT.violet} />
      <rect x="47" y="28" width="6" height="12" rx="3" fill={ACCENT.violet} />
      <ellipse cx="32" cy="34" rx="17.5" ry="15.5" fill={FACE} />
      <Eyes />
    </g>
  ),
  lens: (
    <Blob>
      <circle cx="25.5" cy="33.5" r="5.6" fill="none" stroke={INK} strokeWidth="1.8" />
      <path d="M31 33.5h4" stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="23.5" cy="31.5" r="1.2" fill="#ffffff" opacity="0.7" />
    </Blob>
  ),
  cone: (
    <g>
      <path d="M22 22l10-14 10 14z" fill={ACCENT.rose} />
      <circle cx="32" cy="10" r="2.2" fill={ACCENT.amber} />
      <ellipse cx="32" cy="36" rx="17.5" ry="15.5" fill={FACE} />
      <Eyes />
    </g>
  ),
  leaf: (
    <Blob>
      <path d="M42 18c6 1 10 7 8 12-5-1-9-6-8-12z" fill={ACCENT.moss} />
      <path d="M42 22c2 2 4 5 5 8" stroke={FACE} strokeWidth="1.2" fill="none" />
    </Blob>
  ),
  blush: (
    <Blob>
      <ellipse cx="22" cy="38" rx="3.2" ry="2" fill={ACCENT.rose} opacity="0.7" />
      <ellipse cx="42" cy="38" rx="3.2" ry="2" fill={ACCENT.rose} opacity="0.7" />
    </Blob>
  ),
  ribbon: (
    <Blob>
      <path d="M24 46c2 4 6 6 8 6s6-2 8-6" fill="none" stroke={ACCENT.rose} strokeWidth="2.4" />
      <path d="M28 48l-4 6M36 48l4 6" stroke={ACCENT.rose} strokeWidth="2" strokeLinecap="round" />
    </Blob>
  ),
  crown: (
    <g>
      <path d="M18 24l5-8 5 5 4-9 4 9 5-5 5 8z" fill={ACCENT.amber} />
      <circle cx="23" cy="18" r="1.6" fill={ACCENT.soft} />
      <circle cx="32" cy="14" r="1.6" fill={ACCENT.rose} />
      <circle cx="41" cy="18" r="1.6" fill={ACCENT.violet} />
      <ellipse cx="32" cy="36" rx="17.5" ry="15.5" fill={FACE} />
      <Eyes />
    </g>
  ),
  moon: (
    <Blob>
      <path d="M44 18a7 7 0 1 0 0 12 5.5 5.5 0 1 1 0-12z" fill={ACCENT.soft} />
    </Blob>
  ),
}

export function AgentAvatarIcon({ id, title }: { id: AvatarId; title?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className="avatar-icon"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      {ICONS[id]}
    </svg>
  )
}
