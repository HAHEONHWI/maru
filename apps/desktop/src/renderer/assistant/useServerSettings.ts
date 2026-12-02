import { useEffect, useState } from 'react'
import type { ServerSettingsApi, ServerSettingsSnapshot } from '../../shared/server-settings'

export function useServerSettings(api: ServerSettingsApi | null): ServerSettingsSnapshot {
  const [snapshot, setSnapshot] = useState<ServerSettingsSnapshot>({ state: 'off' })
  useEffect(() => {
    if (!api) return
    let live = true
    const off = api.onChange((next) => live && setSnapshot(next))
    void api.snapshot().then((next) => live && setSnapshot(next))
    return () => {
      live = false
      off()
    }
  }, [api])
  return snapshot
}
