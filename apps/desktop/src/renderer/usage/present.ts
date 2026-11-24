import type { UsageAgentName, UsageAgentView, UsageLimitView } from '../../shared/usage'

export const AGENT_LABEL: Record<UsageAgentName, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  grok: 'Grok',
  antigravity: 'Antigravity',
}

export const USAGE_SORTS = ['used', 'resets', 'name'] as const
export type UsageSort = (typeof USAGE_SORTS)[number]

/** A bar at or above this percent uses the warning colour. Chips stay neutral. */
export const WARNING_AT = 90

const GENERIC = new Set([
  'all models',
  'claude',
  'codex',
  'cursor',
  'grok',
  'antigravity',
  'gemini',
  'usage',
])

const FIVE_HOURS = 300
const DAY = 1_440
const WEEK = 10_080
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY_MS = 24 * HOUR

export function roundPercent(value: number): number {
  return Math.round(value)
}

export function countdown(resetsAt: string | null, now: number): string | null {
  if (resetsAt === null) return null
  const at = Date.parse(resetsAt)
  if (!Number.isFinite(at)) return null
  const ms = at - now
  if (ms <= 0) return 'now'
  if (ms < MINUTE) return '<1m'
  const minutes = Math.floor(ms / MINUTE)
  if (ms < HOUR) return `${minutes}m`
  const hours = Math.floor(ms / HOUR)
  const mins = Math.floor((ms % HOUR) / MINUTE)
  if (ms < DAY_MS) return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`
  let days = Math.floor(ms / DAY_MS)
  // Round the leftover hour. Flooring it shows 6d 18h when 6d 19h remains.
  let hrs = Math.round((ms % DAY_MS) / HOUR)
  if (hrs === 24) {
    days += 1
    hrs = 0
  }
  return hrs === 0 ? `${days}d` : `${days}d ${hrs}h`
}

export function windowLabel(minutes: number | null): string | null {
  if (minutes === null) return null
  if (minutes === FIVE_HOURS) return '5-hour'
  if (minutes === DAY) return 'daily'
  if (minutes === WEEK) return 'weekly'
  if (minutes % WEEK === 0) return `${minutes / WEEK}-week`
  if (minutes % DAY === 0) return `${minutes / DAY}-day`
  if (minutes % 60 === 0) return `${minutes / 60}-hour`
  return `${minutes} min`
}

export type Headline = {
  readonly meter: UsageLimitView
  readonly percent: number
  readonly warn: boolean
  readonly callout: string
  readonly chip: string
}

/** Meter is the fullest generic limit. Callout names a specific limit only when it is hotter. */
export function headline(agent: UsageAgentView, now: number): Headline | null {
  if (agent.unknown !== null || agent.limits.length === 0) return null
  const generic = agent.limits.filter((limit) => isGeneric(limit.name))
  const meter = fullest(generic.length > 0 ? generic : agent.limits)
  if (meter === null) return null
  const percent = roundPercent(meter.usedPercent)
  const hottest = fullest(agent.limits.filter((limit) => !isGeneric(limit.name)))
  const hotPercent = hottest === null ? null : roundPercent(hottest.usedPercent)
  const soon = countdown(soonestReset(agent.limits), now)
  const callout =
    hottest !== null && hotPercent !== null && hotPercent > percent
      ? `${hottest.name} ${hotPercent}%`
      : (soon ?? meter.name)
  const top = fullest(agent.limits)
  const chip =
    top !== null && !isGeneric(top.name)
      ? `${roundPercent(top.usedPercent)}% ${top.name}`
      : soon
        ? `${percent}% ${soon}`
        : `${percent}%`
  return { meter, percent, warn: percent >= WARNING_AT, callout, chip }
}

export function sortAgents(agents: readonly UsageAgentView[], sort: UsageSort): UsageAgentView[] {
  const copy = [...agents]
  copy.sort((a, b) => {
    if (sort === 'name') return label(a).localeCompare(label(b))
    if (sort === 'used') {
      const used = usedRank(b) - usedRank(a)
      return used !== 0 ? used : label(a).localeCompare(label(b))
    }
    const left = resetRank(a)
    const right = resetRank(b)
    if (left !== right) return left < right ? -1 : 1
    return label(a).localeCompare(label(b))
  })
  return copy
}

function soonestReset(limits: readonly UsageLimitView[]): string | null {
  let best: number | null = null
  let iso: string | null = null
  for (const limit of limits) {
    if (limit.resetsAt === null) continue
    const at = Date.parse(limit.resetsAt)
    if (!Number.isFinite(at)) continue
    if (best === null || at < best) {
      best = at
      iso = limit.resetsAt
    }
  }
  return iso
}

function label(agent: UsageAgentView): string {
  return AGENT_LABEL[agent.agent]
}

function isGeneric(name: string): boolean {
  return GENERIC.has(name.toLowerCase())
}

function fullest(limits: readonly UsageLimitView[]): UsageLimitView | null {
  let best: UsageLimitView | null = null
  for (const limit of limits) {
    if (best === null || hotter(limit, best)) best = limit
  }
  return best
}

function hotter(a: UsageLimitView, b: UsageLimitView): boolean {
  const used = roundPercent(a.usedPercent) - roundPercent(b.usedPercent)
  if (used !== 0) return used > 0
  return resetTime(a) < resetTime(b)
}

function resetTime(limit: UsageLimitView): number {
  if (limit.resetsAt === null) return Number.POSITIVE_INFINITY
  const at = Date.parse(limit.resetsAt)
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY
}

function usedRank(agent: UsageAgentView): number {
  if (agent.unknown !== null || agent.limits.length === 0) return -1
  const top = fullest(agent.limits)
  return top === null ? -1 : roundPercent(top.usedPercent)
}

function resetRank(agent: UsageAgentView): number {
  const iso = soonestReset(agent.limits)
  if (iso === null) return Number.POSITIVE_INFINITY
  const at = Date.parse(iso)
  return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY
}
