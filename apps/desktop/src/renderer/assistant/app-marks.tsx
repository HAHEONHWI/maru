import { APP_MARK_PATHS } from './app-mark-paths'

export function AppMark({ id }: { id: string }) {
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
