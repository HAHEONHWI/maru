export type ParsedMark = {
  viewBox: string
  fill: string
  fillRule?: 'evenodd' | 'nonzero'
  paths: readonly string[]
}

const VIEW_BOX = /viewBox="([^"]+)"/
const FILL = /fill="([^"]+)"/
const FILL_RULE = /fill-rule="(evenodd|nonzero)"/
const PATH = /\bd="([^"]+)"/g

/** Reads a vendored mark. The file keeps the published geometry. */
export function parseMark(svg: string): ParsedMark {
  const viewBox = VIEW_BOX.exec(svg)?.[1]
  const fill = FILL.exec(svg)?.[1]
  const fillRule = FILL_RULE.exec(svg)?.[1]
  const paths = [...svg.matchAll(PATH)].flatMap((match) => (match[1] ? [match[1]] : []))
  if (!viewBox || !fill || paths.length === 0) {
    throw new Error('vendor mark is missing a viewBox, fill, or path')
  }
  return fillRule === 'evenodd' || fillRule === 'nonzero'
    ? { viewBox, fill, fillRule, paths }
    : { viewBox, fill, paths }
}
