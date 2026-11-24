import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useRef, useState } from 'react'
import type {
  UsageAgentName,
  UsageAgentView,
  UsageLimitView,
  UsageListView,
} from '../../shared/usage'
import { Icon } from '../assistant/icons'
import { requestOpenSettings } from '../assistant/settingsNav'
import { formatStamp } from '../assistant/timeline'
import { IconButton } from '../assistant/ui'
import { readFakeUsage } from './fixture'
import {
  AGENT_LABEL,
  USAGE_SORTS,
  WARNING_AT,
  countdown,
  headline,
  roundPercent,
  sortAgents,
  windowLabel,
  type UsageSort,
} from './present'
import './usage.css'

export type UsageSource = {
  list(refresh: boolean): Promise<UsageListView | null>
}

type UsageDockProps = {
  source?: UsageSource | null
  now?: () => number
  onManageAccounts?: () => void
}

const SORT_LABEL: Record<UsageSort, string> = {
  used: 'Used',
  resets: 'Resets soon',
  name: 'Name',
}

export function UsageDock({ source, now = Date.now, onManageAccounts }: UsageDockProps) {
  const [list, setList] = useState<UsageListView | null>(() =>
    source === undefined ? readFakeUsage(window.location.search, now()) : null,
  )
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'compact' | 'detailed'>('compact')
  const [sort, setSort] = useState<UsageSort>('used')
  const [expanded, setExpanded] = useState<ReadonlySet<UsageAgentName>>(() => new Set())
  const rootRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const token = useRef(0)

  useEffect(() => {
    if (source === undefined && fakeOn()) return
    const active = source === undefined ? sourceFromWindow() : source
    if (!active) return
    const mine = ++token.current
    let alive = true
    void active.list(false).then((next) => {
      if (alive && mine === token.current && next) setList(next)
    })
    return () => {
      alive = false
    }
  }, [source])

  useEffect(() => {
    if (!open) return
    dialogRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointer = (event: MouseEvent) => {
      const root = rootRef.current
      if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointer)
    }
  }, [open])

  async function reload(refresh: boolean) {
    const mine = ++token.current
    const active = source === undefined ? sourceFromWindow() : source
    if (!active) {
      if (!refresh || source !== undefined) return
      const next = readFakeUsage(window.location.search, now())
      if (next && mine === token.current) {
        setList({ ...next, checkedAt: new Date(now()).toISOString() })
      }
      return
    }
    const next = await active.list(refresh)
    if (mine === token.current && next) setList(next)
  }

  if (!list) return null
  const clock = now()
  const rows = sortAgents(list.agents, sort)
  const chips = sortAgents(list.agents, 'used')
  const checked = Date.parse(list.checkedAt)

  function toggle(agent: UsageAgentName) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(agent)) next.delete(agent)
      else next.add(agent)
      return next
    })
  }

  function manage() {
    if (onManageAccounts) onManageAccounts()
    else requestOpenSettings('account')
    setOpen(false)
  }

  return (
    <div className="usage-dock" ref={rootRef}>
      <button
        type="button"
        className="usage-strip"
        aria-label="Usage, all agents"
        aria-expanded={open}
        aria-controls="usage-popover"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="usage-kicker">Used</span>
        <span className="usage-chips">
          {chips.map((agent) => (
            <span key={agent.agent} className="usage-chip">
              {headline(agent, clock)?.chip ?? 'unknown'}
            </span>
          ))}
        </span>
      </button>
      <IconButton
        label="Refresh usage"
        icon="retry"
        iconSize={16}
        size="sm"
        onClick={() => void reload(true)}
      />
      {open && (
        <div
          id="usage-popover"
          ref={dialogRef}
          className="usage-popover"
          role="dialog"
          aria-modal="false"
          aria-label="Usage"
          data-view={view}
          tabIndex={-1}
        >
          <header className="usage-head">
            <div className="usage-title-row">
              <h2 className="usage-title">Usage · all agents</h2>
              <IconButton
                label="Refresh usage"
                icon="retry"
                iconSize={16}
                size="sm"
                onClick={() => void reload(true)}
              />
            </div>
            <p className="usage-checked">
              {Number.isFinite(checked) ? `Checked ${formatStamp(checked, clock)}` : 'Checked'}
            </p>
            <div className="usage-controls">
              <RadioGroup.Root
                className="segmented"
                orientation="horizontal"
                aria-label="Usage detail"
                value={view}
                onValueChange={(value) => {
                  if (value === 'compact' || value === 'detailed') setView(value)
                }}
              >
                <RadioGroup.Item value="detailed" className="segment">
                  Detailed
                </RadioGroup.Item>
                <RadioGroup.Item value="compact" className="segment">
                  Compact
                </RadioGroup.Item>
              </RadioGroup.Root>
              <select
                className="usage-sort"
                aria-label="Sort"
                value={sort}
                onChange={(event) => {
                  const next = USAGE_SORTS.find((item) => item === event.target.value)
                  if (next) setSort(next)
                }}
              >
                {USAGE_SORTS.map((item) => (
                  <option key={item} value={item}>
                    {SORT_LABEL[item]}
                  </option>
                ))}
              </select>
            </div>
          </header>
          <div className="usage-body">
            {rows.map((agent) => (
              <AgentRow
                key={agent.agent}
                agent={agent}
                clock={clock}
                open={view === 'detailed' || expanded.has(agent.agent)}
                onToggle={() => {
                  if (view !== 'detailed') toggle(agent.agent)
                }}
              />
            ))}
          </div>
          <footer className="usage-foot">
            <button type="button" onClick={() => setView('detailed')}>
              Usage details & history
            </button>
            <button type="button" onClick={manage}>
              Manage Accounts…
            </button>
          </footer>
        </div>
      )}
    </div>
  )
}

function AgentRow({
  agent,
  clock,
  open,
  onToggle,
}: {
  agent: UsageAgentView
  clock: number
  open: boolean
  onToggle: () => void
}) {
  const line = headline(agent, clock)
  const name = AGENT_LABEL[agent.agent]
  return (
    <div className="usage-agent" data-agent={agent.agent}>
      <button type="button" className="usage-row" aria-expanded={open} onClick={onToggle}>
        <span className="usage-mark" aria-hidden="true">
          {name.slice(0, 1)}
        </span>
        <span className="usage-id">
          <span className="usage-name">{name}</span>
          {agent.plan && <span className="usage-plan">{agent.plan}</span>}
        </span>
        <span className="usage-callout">{line ? line.callout : 'unknown'}</span>
        <strong className="usage-percent">{line ? `${line.percent}%` : ''}</strong>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        {!open && line && (
          <UsageMeter name={line.meter.name} percent={line.percent} warn={line.warn} />
        )}
      </button>
      {open && agent.unknown && <p className="usage-note">{agent.unknown}</p>}
      {open && agent.limits.length > 0 && (
        <ul className="usage-limits">
          {agent.limits.map((limit, index) => (
            <LimitRow
              key={`${limit.name}-${limit.window ?? 'none'}-${index}`}
              limit={limit}
              clock={clock}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function LimitRow({ limit, clock }: { limit: UsageLimitView; clock: number }) {
  const percent = roundPercent(limit.usedPercent)
  const span = windowLabel(limit.window)
  const when = resetLine(limit.resetsAt, clock)
  return (
    <li className="usage-limit">
      <span>
        {limit.name}
        {span ? ` · ${span}` : ''}
      </span>
      <strong className="usage-percent">{percent}%</strong>
      <span className="usage-reset">{when}</span>
      <UsageMeter name={limit.name} percent={percent} warn={percent >= WARNING_AT} />
    </li>
  )
}

function UsageMeter({ name, percent, warn }: { name: string; percent: number; warn: boolean }) {
  return (
    <span
      className="usage-meter"
      role="meter"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      data-warn={warn ? 'true' : undefined}
    >
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  )
}

function resetLine(resetsAt: string | null, clock: number): string {
  const left = countdown(resetsAt, clock)
  if (resetsAt === null) return left ?? ''
  const at = Date.parse(resetsAt)
  if (!Number.isFinite(at)) return left ?? ''
  const stamp = formatStamp(at, clock)
  return left ? `${left} · ${stamp}` : stamp
}

function fakeOn(): boolean {
  return new URLSearchParams(window.location.search).get('fake') === '1'
}

function sourceFromWindow(): UsageSource | null {
  const usage = window.maru?.usage
  if (!usage) return null
  return {
    async list(refresh) {
      try {
        const result = await usage.list(refresh)
        return result.ok ? result.list : null
      } catch {
        return null
      }
    },
  }
}
