import type { LocationId, LocationView, RunState } from '../../shared/runs'
import type { ServerLocation } from '../../shared/server-devices'
import { t, type MessageKey } from '../i18n'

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
  return (
    locations?.find((location) => location.id === id)?.label ??
    (id.startsWith('ssh:') ? id.slice('ssh:'.length) : t('runs.location.thisComputer'))
  )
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
