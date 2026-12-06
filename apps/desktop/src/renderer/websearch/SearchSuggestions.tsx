import type { RunStep } from '../../shared/assistant'
import { useT } from '../i18n'
import './search-suggestions.css'

const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox'

function suggestionsDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><base target="_blank"><style>html,body{margin:0;background:transparent;overflow:hidden}body{padding:1px}</style></head><body>${html}</body></html>`
}

export function SearchSuggestionsFrame({ html }: { html: string }) {
  const t = useT()
  return (
    <iframe
      className="search-suggestions"
      title={t('websearch.suggestions')}
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={suggestionsDocument(html)}
    />
  )
}

export function SearchSuggestions({ steps }: { steps: readonly RunStep[] }) {
  const seen = new Set<string>()
  const shown = steps.filter((step) => {
    const html = step.suggestions?.html
    if (!html || seen.has(html)) return false
    seen.add(html)
    return true
  })
  return shown.map((step) => (
    <SearchSuggestionsFrame key={step.id} html={step.suggestions?.html ?? ''} />
  ))
}
