export function readMigrated(key: string, legacyKey: string): string | null {
  const current = window.localStorage.getItem(key)
  const legacy = window.localStorage.getItem(legacyKey)
  if (legacy === null) return current
  if (current === null) window.localStorage.setItem(key, legacy)
  window.localStorage.removeItem(legacyKey)
  return current ?? legacy
}
