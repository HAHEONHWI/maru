import { useEffect, useState } from 'react'
import type { ServerDevicesApi, ServerDevicesSnapshot } from '../../shared/server-devices'

export function serverDevicesApi(): ServerDevicesApi | null {
  return (typeof window === 'undefined' ? undefined : window.maru?.serverDevices) ?? null
}

export function useServerDevices(
  api: ServerDevicesApi | null = serverDevicesApi(),
): ServerDevicesSnapshot {
  const [snapshot, setSnapshot] = useState<ServerDevicesSnapshot>({ state: 'off' })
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
