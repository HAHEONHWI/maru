import { randomUUID } from 'node:crypto'
import type { Device, EventFrame } from '@chaeyn/maru-protocol'
import {
  probeFailure,
  type ServerDevice,
  type ServerDeviceAdd,
  type ServerDeviceRename,
  type ServerDeviceResult,
  type ServerDevicesSnapshot,
} from '../../shared/server-devices'
import { MaruServerCallError } from './client'
import type { ServerSettingsSource } from './settings'

export type ServerDevicesService = {
  snapshot(): ServerDevicesSnapshot
  add(input: ServerDeviceAdd): Promise<ServerDeviceResult>
  rename(input: ServerDeviceRename): Promise<ServerDeviceResult>
  revoke(id: string): Promise<ServerDeviceResult>
  onChange(listener: (snapshot: ServerDevicesSnapshot) => void): () => void
  stop(): void
}

export type ServerDevicesServiceDeps = {
  source: ServerSettingsSource
  self: () => string | null
  newId?: () => string
  log?: (message: string) => void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failure(error: unknown): ServerDeviceResult {
  return { ok: false, error: errorText(error), problem: null }
}

export function createServerDevicesService(deps: ServerDevicesServiceDeps): ServerDevicesService {
  const { source } = deps
  const newKey = deps.newId ?? randomUUID
  const listeners = new Set<(snapshot: ServerDevicesSnapshot) => void>()
  const rows = new Map<string, Device>()
  let loaded = false
  let error: string | null = null
  let loading = false
  let generation = 0
  let connected = false

  const view = (): ServerDevice[] => {
    const self = deps.self()
    return [...rows.values()]
      .filter((device) => !device.revoked)
      .map((device) => ({
        id: device.id,
        kind: device.kind,
        name: device.name,
        sshAlias: device.kind === 'ssh' ? device.sshAlias : null,
        pairedAt: device.pairedAt,
        lastSeenAt: device.lastSeenAt,
        self: device.id === self,
      }))
      .sort((a, b) => Number(b.kind === 'primary') - Number(a.kind === 'primary'))
  }

  const snapshot = (): ServerDevicesSnapshot => {
    if (source.url() === null) return { state: 'off' }
    if (!source.isConnected()) return { state: 'offline', devices: loaded ? view() : null }
    if (loaded) return { state: 'ready', devices: view() }
    if (error !== null && !loading) return { state: 'failed', error }
    return { state: 'loading' }
  }

  let last = JSON.stringify(snapshot())

  const emit = () => {
    const next = snapshot()
    const text = JSON.stringify(next)
    if (text === last) return
    last = text
    for (const listener of listeners) listener(next)
  }

  const upsert = (device: Device) => {
    rows.set(device.id, device)
    emit()
  }

  const hydrate = async () => {
    generation += 1
    const run = generation
    loading = true
    emit()
    try {
      const result = await source.call('device.list', {})
      if (run !== generation) return
      rows.clear()
      for (const device of result.devices) rows.set(device.id, device)
      loaded = true
      loading = false
      error = null
      emit()
    } catch (failed) {
      if (run !== generation) return
      loading = false
      error = errorText(failed)
      deps.log?.(`device.list failed: ${error}`)
      emit()
    }
  }

  const handleStatus = () => {
    if (source.url() === null) {
      generation += 1
      rows.clear()
      loaded = false
      loading = false
      error = null
      connected = false
      emit()
      return
    }
    const now = source.isConnected()
    if (now && !connected) void hydrate()
    connected = now
    emit()
  }

  const handleEvent = (frame: EventFrame) => {
    if (frame.event === 'device') upsert(frame.data)
    else if (frame.event === 'reset' && source.isConnected()) void hydrate()
  }

  const offEvent = source.onEvent(handleEvent)
  const offStatus = source.onStatusChange(handleStatus)
  handleStatus()

  const offline = (): ServerDeviceResult | null =>
    source.isConnected()
      ? null
      : { ok: false, error: 'Maru Server is not connected.', problem: null }

  return {
    snapshot,
    async add(input) {
      const refused = offline()
      if (refused) return refused
      try {
        const result = await source.call('device.add', {
          kind: 'ssh',
          name: input.name.trim() || input.host,
          host: input.host,
          key: newKey(),
        })
        if (result.kind === 'ssh') upsert(result.device)
        return { ok: true }
      } catch (failed) {
        if (failed instanceof MaruServerCallError && failed.code === 'unavailable') {
          return { ok: false, ...probeFailure(failed.message) }
        }
        return failure(failed)
      }
    },
    async rename(input) {
      const refused = offline()
      if (refused) return refused
      try {
        upsert(await source.call('device.rename', { ...input, key: newKey() }))
        return { ok: true }
      } catch (failed) {
        return failure(failed)
      }
    },
    async revoke(id) {
      const refused = offline()
      if (refused) return refused
      try {
        await source.call('device.revoke', { id, key: newKey() })
        const row = rows.get(id)
        if (row) upsert({ ...row, revoked: true })
        return { ok: true }
      } catch (failed) {
        return failure(failed)
      }
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    stop() {
      generation += 1
      offEvent()
      offStatus()
      listeners.clear()
    },
  }
}
