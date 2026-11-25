import { PROVIDER_MARK_IDS, type ProviderMarkId } from '../provider-mark-paths'
import { parseMark, type ParsedMark } from './parse-mark'
import './provider-mark.css'

const SOURCES = import.meta.glob<string>('./vendor/provider/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})

function source(id: string): string {
  const file = Object.entries(SOURCES).find(([path]) => path.endsWith(`/${id}.svg`))
  if (!file?.[1]) throw new Error(`missing provider mark: ${id}`)
  return file[1]
}

const MARKS: Record<ProviderMarkId, ParsedMark> = Object.fromEntries(
  PROVIDER_MARK_IDS.map((id) => [id, parseMark(source(id))]),
) as Record<ProviderMarkId, ParsedMark>

/** Real agent mark, one size, filled with the icon/secondary token. */
export function ProviderMark({ id }: { id: ProviderMarkId }) {
  const mark = MARKS[id]
  return (
    <svg
      className="models-mark provider-mark"
      viewBox={mark.viewBox}
      width="20"
      height="20"
      aria-hidden="true"
      fill={mark.fill}
      fillRule={mark.fillRule}
    >
      {mark.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
