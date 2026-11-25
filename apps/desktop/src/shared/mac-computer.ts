export const MAC_COMPUTER_CHANNELS = {
  status: 'mac-computer:status',
  guide: 'mac-computer:guide',
  aside: 'mac-computer:aside',
} as const

export type MacPermissionState = 'granted' | 'denied' | 'not_required' | 'unknown'

export type MacComputerReady = {
  ok: true
  connected: true
  agentDesktop: { installed: boolean; version: string | null; pinned: boolean }
  permissions: { accessibility: MacPermissionState; screenRecording: MacPermissionState }
  aside: { installed: boolean; version: string | null }
  asideEnabled: boolean
  install: string
}

export type MacComputerStatus = MacComputerReady | { ok: false; connected: boolean; error: string }

export type MacComputerGuide = { ok: boolean; text: string }

export type MacComputerAside = { ok: boolean; asideEnabled: boolean; error?: string }

export type MacComputerApi = {
  status(): Promise<MacComputerStatus>
  guide(): Promise<MacComputerGuide>
  setAside(enabled: boolean): Promise<MacComputerAside>
}

function isState(value: unknown): value is MacPermissionState {
  return (
    value === 'granted' || value === 'denied' || value === 'not_required' || value === 'unknown'
  )
}

/** First JSON line from `mac_status`. Permission states only; other fields are ignored. */
export function macStatusFromText(text: string): Omit<MacComputerReady, 'ok' | 'connected'> | null {
  const line = text.split('\n')[0] ?? ''
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const row = parsed as Record<string, unknown>
  const agent = objectOf(row['agentDesktop'])
  const permissions = objectOf(row['permissions'])
  const aside = objectOf(row['aside'])
  if (agent === null || permissions === null || aside === null) return null
  if (typeof row['asideEnabled'] !== 'boolean' || typeof row['install'] !== 'string') return null
  return {
    agentDesktop: {
      installed: agent['installed'] === true,
      version: typeof agent['version'] === 'string' ? agent['version'] : null,
      pinned: agent['pinned'] === true,
    },
    permissions: {
      accessibility: stateOf(permissions['accessibility']),
      screenRecording: stateOf(permissions['screenRecording']),
    },
    aside: {
      installed: aside['installed'] === true,
      version: typeof aside['version'] === 'string' ? aside['version'] : null,
    },
    asideEnabled: row['asideEnabled'],
    install: row['install'],
  }
}

export function macAsideFromText(text: string): boolean | null {
  try {
    const parsed = JSON.parse(text) as unknown
    if (typeof parsed !== 'object' || parsed === null) return null
    const aside = (parsed as { aside?: unknown }).aside
    return typeof aside === 'boolean' ? aside : null
  } catch {
    return null
  }
}

function stateOf(value: unknown): MacPermissionState {
  return isState(value) ? value : 'unknown'
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}
