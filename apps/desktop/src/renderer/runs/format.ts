import type { LocationId, LocationView, RunState } from '../../shared/runs'
import type { ServerLocation } from '../../shared/server-devices'
import { t, type MessageKey } from '../i18n'

const LOCAL_NAMES: Readonly<Record<string, MessageKey>> = {
  'This Mac': 'system.mac.title',
  'This computer': 'system.thisComputer',
}

export function locationDisplayLabel(id: string, label: string): string {
  if (id !== 'local') return label
  const key = LOCAL_NAMES[label]
  return key ? t(key) : label || t('system.thisComputer')
}

const STATE_LABEL: Record<RunState, MessageKey> = {
  running: 'runs.state.running',
  succeeded: 'runs.state.succeeded',
  failed: 'runs.state.failed',
  stopped: 'runs.state.stopped',
  interrupted: 'runs.state.interrupted',
}

export function runStateLabel(state: RunState): string {
  return t(STATE_LABEL[state])
}

export function locationLabel(
  locations: readonly LocationView[] | undefined,
  id: LocationId,
): string {
  const found = locations?.find((location) => location.id === id)
  if (found) return locationDisplayLabel(found.id, found.label)
  return id.startsWith('ssh:') ? id.slice('ssh:'.length) : t('runs.location.thisComputer')
}

export function serverLocationAutomaticLabel(): string {
  return t('runs.location.automatic')
}

export function serverLocationLabel(
  locations: readonly ServerLocation[],
  device: string | null,
): string {
  if (device === null) return serverLocationAutomaticLabel()
  return (
    locations.find((location) => location.device === device)?.label ??
    t('runs.location.removedDevice')
  )
}
