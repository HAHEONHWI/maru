import { markSource } from './mark-source'

export function AppMark({ id, image = null }: { id: string; image?: string | null }) {
  const source = markSource(id, image)
  if (source.kind === 'logo' || source.kind === 'brand') {
    return (
      <span
        className="app-mark-slot"
        data-mark={source.id}
        dangerouslySetInnerHTML={{ __html: source.svg }}
      />
    )
  }
  if (source.kind === 'image') {
    return <img className="app-mark app-mark-image" src={source.src} alt="" />
  }
  if (source.kind === 'letter') {
    return (
      <span className="app-mark app-mark-fallback" aria-hidden="true">
        {source.letter}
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
      {source.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
