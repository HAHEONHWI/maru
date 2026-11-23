import type { LocationId, LocationView, RunState } from '../../shared/runs'
import type { ServerLocation } from '../../shared/server-devices'

export const STATE_LABEL: Record<RunState, string> = {
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
}

export function locationLabel(
  locations: readonly LocationView[] | undefined,
  id: LocationId,
): string {
  return (
    locations?.find((location) => location.id === id)?.label ??
    (id.startsWith('ssh:') ? id.slice('ssh:'.length) : 'This computer')
  )
}

export const SERVER_LOCATION_AUTOMATIC = 'Automatic'

export function serverLocationLabel(
  locations: readonly ServerLocation[],
  device: string | null,
): string {
  if (device === null) return SERVER_LOCATION_AUTOMATIC
  return locations.find((location) => location.device === device)?.label ?? 'Removed device'
}
