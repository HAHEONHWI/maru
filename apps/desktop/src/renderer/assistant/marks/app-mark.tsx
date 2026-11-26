import { APP_MARK_PATHS } from '../app-mark-paths'
import { inlineLogo } from './inline-logo'

const SOURCES = import.meta.glob<string>('./vendor/apps/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})

const LOGOS: Record<string, string> = Object.fromEntries(
  Object.entries(SOURCES).flatMap(([path, svg]) => {
    const id = path
      .split('/')
      .pop()
      ?.replace(/\.svg$/, '')
    return id ? [[id, inlineLogo(svg)]] : []
  }),
)

/** Colour service logo when one is vendored. Otherwise a small drawing or a letter. */
export function AppMark({ id }: { id: string }) {
  const logo = LOGOS[id]
  if (logo) {
    return <span className="app-mark-slot" dangerouslySetInnerHTML={{ __html: logo }} />
  }
  const paths = APP_MARK_PATHS[id]
  if (paths === undefined) {
    const letter =
      id
        .replace(/[^a-z0-9]/gi, '')
        .slice(0, 1)
        .toUpperCase() || '?'
    return (
      <span className="app-mark app-mark-fallback" aria-hidden="true">
        {letter}
      </span>
    )
  }
  return (
    <svg
      className="app-mark"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
