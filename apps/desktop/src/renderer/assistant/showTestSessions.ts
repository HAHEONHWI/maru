export const SHOW_TEST_SESSIONS_KEY = 'maru.show-test-sessions'

export function loadShowTestSessions(): boolean {
  try {
    const raw = window.localStorage.getItem(SHOW_TEST_SESSIONS_KEY)
    if (raw == null) return false
    return raw === '1' || raw === 'true'
  } catch {
    return false
  }
}

export function saveShowTestSessions(value: boolean): void {
  try {
    window.localStorage.setItem(SHOW_TEST_SESSIONS_KEY, value ? '1' : '0')
  } catch {
    // Storage can be unavailable; the toggle still applies for this session.
  }
}
