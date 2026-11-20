import type { LocationId, LocationView, RunEngine, RunState, RunSummary } from '../../shared/runs'
import type { ServerLocation } from '../../shared/server-devices'

export const STATE_LABEL: Record<RunState, string> = {
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
}

export const ENGINE_LABEL: Record<RunEngine, string> = {
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`
  return `${Math.floor(s / 86_400)}d ${Math.floor(s / 3600) % 24}h`
}

export function formatAgo(at: number, now: number): string {
  const s = Math.floor((now - at) / 1000)
  if (s < 5) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

export function runElapsed(run: RunSummary, now: number): number | null {
  if (run.state === 'running') return now - run.startedAt
  return run.endedAt === null ? null : run.endedAt - run.startedAt
}

export function runDetail(run: RunSummary): string | null {
  return run.state === 'running' ? run.lastLine : (run.resultFirstLine ?? run.lastLine)
}

/** Falls back to the host while a listing that names the location has not arrived. */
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
