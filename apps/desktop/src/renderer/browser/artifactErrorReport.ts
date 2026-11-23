import type { ArtifactPageError } from './artifactPageErrors'

export const MAX_REPORT_ERRORS = 5
export const MAX_REPORT_CHARS = 2000

function header(pageName: string, total: number): string {
  const noun = total === 1 ? 'error' : 'errors'
  return `The page "${pageName}" reported ${String(total)} ${noun}.`
}

export function artifactErrorReport(
  pageName: string,
  errors: readonly ArtifactPageError[],
): string {
  const shown = errors.slice(-MAX_REPORT_ERRORS)
  const lines = shown.map((error, index) => `${String(index + 1)}. ${error.text}`)
  const text = [header(pageName, errors.length), ...lines].join('\n')
  if (text.length > MAX_REPORT_CHARS) return `${text.slice(0, MAX_REPORT_CHARS - 1)}…`
  return text
}
