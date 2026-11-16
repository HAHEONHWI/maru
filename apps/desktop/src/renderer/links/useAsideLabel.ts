import { useEffect, useState } from 'react'

let cachedBrowserName: string | null = null
let inflight: Promise<string> | null = null

function loadBrowserName(): Promise<string> {
  if (cachedBrowserName) return Promise.resolve(cachedBrowserName)
  if (inflight) return inflight
  const api = typeof window !== 'undefined' ? window.maru?.browser : undefined
  if (!api?.defaultBrowserName) {
    cachedBrowserName = 'browser'
    return Promise.resolve(cachedBrowserName)
  }
  inflight = api
    .defaultBrowserName()
    .then((name) => {
      cachedBrowserName = name || 'browser'
      return cachedBrowserName
    })
    .catch(() => {
      cachedBrowserName = 'browser'
      return cachedBrowserName
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** Label for "Open in Aside", e.g. "Open in Chrome". */
export function useAsideLabel(): string {
  const [label, setLabel] = useState(() =>
    cachedBrowserName ? `Open in ${cachedBrowserName}` : 'Open in browser',
  )
  useEffect(() => {
    let live = true
    void loadBrowserName().then((name) => {
      if (live) setLabel(`Open in ${name}`)
    })
    return () => {
      live = false
    }
  }, [])
  return label
}

/** Test helper: clear the cached default-browser name. */
export function resetAsideLabelCache(): void {
  cachedBrowserName = null
  inflight = null
}
