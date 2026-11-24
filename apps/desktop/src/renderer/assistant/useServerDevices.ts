import { useEffect, useState } from 'react'
import type { ServerDevicesApi, ServerDevicesSnapshot } from '../../shared/server-devices'
import { createFakeDevices, fakeDevicesMode } from './fakeDevices'

let fake: ServerDevicesApi | null = null

export function serverDevicesApi(): ServerDevicesApi | null {
  if (typeof window === 'undefined') return null
  const query = new URLSearchParams(window.location.search)
  const mode = query.get('fake') === '1' ? fakeDevicesMode(query) : null
  if (mode) return (fake ??= createFakeDevices(mode))
  return window.maru?.serverDevices ?? null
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
