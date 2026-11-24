import { MARU_SERVER_PORT, type MaruServerReach } from '../../shared/connection'

type ReachKind = MaruServerReach['kind']

export const REACH_KINDS: readonly { id: ReachKind; label: string }[] = [
  { id: 'address', label: 'At an address' },
  { id: 'ssh', label: 'Over ssh' },
]

export type ReachDraft = { kind: ReachKind; url: string; host: string; port: string }

export function draftOf(reach: MaruServerReach): ReachDraft {
  return reach.kind === 'address'
    ? { kind: 'address', url: reach.url, host: '', port: String(MARU_SERVER_PORT) }
    : { kind: 'ssh', url: '', host: reach.host, port: String(reach.port) }
}

export function reachOf(draft: ReachDraft): MaruServerReach {
  return draft.kind === 'address'
    ? { kind: 'address', url: draft.url.trim() }
    : { kind: 'ssh', host: draft.host.trim(), port: Number(draft.port.trim()) }
}
