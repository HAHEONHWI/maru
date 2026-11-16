export const SHOW_TEST_SESSIONS_KEY = 'maru.show-test-sessions'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: boolean | null = null

function read(): boolean {
  try {
    const raw = window.localStorage.getItem(SHOW_TEST_SESSIONS_KEY)
    if (raw == null) return false
    return raw === '1' || raw === 'true'
  } catch {
    return false
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function loadShowTestSessions(): boolean {
  if (cached === null) cached = read()
  return cached
}

export function saveShowTestSessions(value: boolean): void {
  cached = value
  try {
    window.localStorage.setItem(SHOW_TEST_SESSIONS_KEY, value ? '1' : '0')
  } catch {
    // Storage can be unavailable; the toggle still applies for this session.
  }
  emit()
}

export function subscribeShowTestSessions(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test helper. */
export function resetShowTestSessionsCache(): void {
  cached = null
}
