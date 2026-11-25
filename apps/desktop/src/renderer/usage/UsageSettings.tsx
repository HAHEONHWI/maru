import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useRef, useState } from 'react'
import type { UsageAgentName, UsageAgentView, UsageLimitView } from '../../shared/usage'
import { Icon } from '../assistant/icons'
import { providerMarkId } from '../assistant/provider-mark-paths'
import { ProviderMark } from '../assistant/provider-marks'
import { requestOpenSettings } from '../assistant/settingsNav'
import { IconButton } from '../assistant/ui'
import { readFakeUsage, type UsageLoad } from './fixture'
import {
  AGENT_LABEL,
  WARNING_AT,
  barLabel,
  limitCaption,
  resetsIn,
  roundPercent,
  sortAgents,
  topLimit,
  updatedLabel,
  type UsageSort,
} from './present'
import './usage.css'

export type UsageSource = {
  list(refresh: boolean): Promise<UsageLoad>
}

type UsageSettingsProps = {
  source?: UsageSource | null
  now?: () => number
  onManageAccounts?: () => void
}

const SORT_LABEL: Record<UsageSort, string> = {
  used: 'Used',
  resets: 'Resets',
  name: 'Name',
}

const NEXT_SORT: Record<UsageSort, UsageSort> = {
  used: 'name',
  name: 'resets',
  resets: 'used',
}

const OFFLINE = "Couldn't read usage: Maru Server is not connected"

export function UsageSettings({ source, now = Date.now, onManageAccounts }: UsageSettingsProps) {
  const [fetched, setFetched] = useState<UsageLoad | null>(null)
  const [view, setView] = useState<'detailed' | 'compact'>('detailed')
  const [sort, setSort] = useState<UsageSort>('used')
  const [openAgent, setOpenAgent] = useState<UsageAgentName | null>(null)
  const token = useRef(0)

  useEffect(() => {
    if (source === undefined && readFakeUsage(window.location.search, now()) !== null) return
    const active = source === undefined ? sourceFromWindow() : source
    if (!active) return
    const mine = ++token.current
    let alive = true
    void active.list(false).then((next) => {
      if (alive && mine === token.current) setFetched(next)
    })
    return () => {
      alive = false
    }
  }, [source, now])

  async function reload(refresh: boolean) {
    const mine = ++token.current
    const active = source === undefined ? sourceFromWindow() : source
    if (!active) {
      const fake = source === undefined ? readFakeUsage(window.location.search, now()) : null
      if (fake?.ok && refresh && mine === token.current) {
        setFetched({
          ok: true,
          list: { ...fake.list, checkedAt: new Date(now()).toISOString() },
        })
        return
      }
      if (mine === token.current) setFetched(fake)
      return
    }
    const next = await active.list(refresh)
    if (mine === token.current) setFetched(next)
  }

  function manage() {
    if (onManageAccounts) onManageAccounts()
    else requestOpenSettings('account')
  }

  const clock = now()
  const preview = source === undefined ? readFakeUsage(window.location.search, now()) : null
  const connected = source === undefined ? sourceFromWindow() : source
  const load = fetched ?? preview ?? (connected ? null : { ok: false as const, reason: OFFLINE })
  const failed = load !== null && !load.ok
  const list = load?.ok ? load.list : null
  const opened = list?.agents.find((agent) => agent.agent === openAgent) ?? null
  const mode = opened ? 'detail' : failed ? 'error' : list ? view : 'loading'

  return (
    <section className="usage-panel" data-view={mode} aria-label="Usage">
      {opened ? (
        <AgentDetail
          agent={opened}
          clock={clock}
          onBack={() => setOpenAgent(null)}
          onAdd={manage}
        />
      ) : (
        <>
          <header className="usage-head">
            <h2 className="usage-title">Usage · all agents</h2>
            <div className="usage-controls">
              <IconButton
                label="Refresh usage"
                icon="retry"
                iconSize={16}
                size="sm"
                onClick={() => void reload(true)}
              />
              <button
                type="button"
                className="usage-sort"
                aria-label={`Sort by ${SORT_LABEL[sort]}`}
                onClick={() => setSort((current) => NEXT_SORT[current])}
              >
                {SORT_LABEL[sort]} ⇅
              </button>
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
            </div>
          </header>
          {list && (
            <p className="usage-checked" data-checked={list.checkedAt}>
              {updatedLabel(list.checkedAt, clock)}
            </p>
          )}
          {failed && (
            <p className="usage-error" role="alert">
              {load.reason}
            </p>
          )}
          {!load && <p className="usage-note">Reading usage…</p>}
          {list && (
            <div className="usage-body">
              {sortAgents(list.agents, sort, clock).map((agent) => (
                <AgentRow
                  key={agent.agent}
                  agent={agent}
                  clock={clock}
                  view={view}
                  onOpen={() => setOpenAgent(agent.agent)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function AgentRow({
  agent,
  clock,
  view,
  onOpen,
}: {
  agent: UsageAgentView
  clock: number
  view: 'detailed' | 'compact'
  onOpen: () => void
}) {
  const name = AGENT_LABEL[agent.agent]
  const blocked = agent.unknown !== null || agent.limits.length === 0
  const top = topLimit(agent)
  const topPercent = top ? roundPercent(top.usedPercent) : null
  const reset = !blocked && view === 'detailed' ? resetsIn(agent.limits, clock) : null
  return (
    <button
      type="button"
      className="usage-row"
      data-agent={agent.agent}
      aria-label={`${name} usage`}
      onClick={onOpen}
    >
      <span className="usage-line">
        <AgentMark agent={agent.agent} />
        <span className="usage-id">
          <span className="usage-name">{name}</span>
          {agent.plan && (
            <>
              <span className="usage-sep">{'\u00a0·\u00a0'}</span>
              <span className="usage-plan">{agent.plan}</span>
            </>
          )}
        </span>
        <span className="usage-device">{agent.device}</span>
        {reset && <span className="usage-reset">{reset}</span>}
        {blocked && <span className="usage-note">{agent.unknown ?? 'unknown'}</span>}
        {!blocked && view === 'compact' && top && topPercent !== null && (
          <>
            <span className="usage-callout">
              {barLabel(top, agent.limits)} {topPercent}%
            </span>
            <UsageMeter
              name={barLabel(top, agent.limits)}
              percent={topPercent}
              warn={topPercent >= WARNING_AT}
              inline
            />
          </>
        )}
        <span className="usage-chevron" aria-hidden="true">
          <Icon name="chevronRight" size={14} />
        </span>
      </span>
      {!blocked && view === 'detailed' && (
        <span className="usage-inline">
          {agent.limits.map((limit, index) => (
            <LimitChip
              key={`${limit.name}-${limit.window ?? 'none'}-${index}`}
              limit={limit}
              siblings={agent.limits}
            />
          ))}
        </span>
      )}
    </button>
  )
}

function AgentDetail({
  agent,
  clock,
  onBack,
  onAdd,
}: {
  agent: UsageAgentView
  clock: number
  onBack: () => void
  onAdd: () => void
}) {
  const name = AGENT_LABEL[agent.agent]
  const blocked = agent.unknown !== null || agent.limits.length === 0
  return (
    <div className="usage-detail">
      <header className="usage-head">
        <IconButton
          label="Back to all agents"
          icon="chevronLeft"
          iconSize={16}
          size="sm"
          onClick={onBack}
        />
        <div className="usage-title-block">
          <h2 className="usage-title">
            <AgentMark agent={agent.agent} />
            {name}
          </h2>
          <p className="usage-checked">{updatedLabel(agent.checkedAt, clock)}</p>
        </div>
      </header>
      <article className="usage-account">
        <h3 className="usage-account-title">{agent.plan ?? agent.device}</h3>
        {agent.plan && <p className="usage-device">{agent.device}</p>}
        {blocked ? (
          <p className="usage-note">{agent.unknown ?? 'unknown'}</p>
        ) : (
          <div className="usage-limits">
            {agent.limits.map((limit, index) => (
              <LimitLine
                key={`${limit.name}-${limit.window ?? 'none'}-${index}`}
                limit={limit}
                siblings={agent.limits}
                caption={limitCaption(limit, agent.limits, clock)}
              />
            ))}
          </div>
        )}
      </article>
      <button type="button" className="usage-add" onClick={onAdd}>
        Add another account…
      </button>
    </div>
  )
}

function AgentMark({ agent }: { agent: UsageAgentName }) {
  return (
    <span className="usage-mark" aria-hidden="true">
      <ProviderMark id={providerMarkId(agent)} />
    </span>
  )
}

function LimitChip({
  limit,
  siblings,
}: {
  limit: UsageLimitView
  siblings: readonly UsageLimitView[]
}) {
  const percent = roundPercent(limit.usedPercent)
  const caption = barLabel(limit, siblings)
  return (
    <span className="usage-chip">
      <span className="usage-limit-name">{caption}</span>
      <UsageMeter name={caption} percent={percent} warn={percent >= WARNING_AT} />
      <strong className="usage-percent">{percent}%</strong>
    </span>
  )
}

function LimitLine({
  limit,
  siblings,
  caption,
}: {
  limit: UsageLimitView
  siblings: readonly UsageLimitView[]
  caption: string
}) {
  const percent = roundPercent(limit.usedPercent)
  return (
    <span className="usage-limit">
      <span className="usage-limit-name">{caption}</span>
      <strong className="usage-percent">{percent}%</strong>
      <UsageMeter name={barLabel(limit, siblings)} percent={percent} warn={percent >= WARNING_AT} />
    </span>
  )
}

function UsageMeter({
  name,
  percent,
  warn,
  inline = false,
}: {
  name: string
  percent: number
  warn: boolean
  inline?: boolean
}) {
  return (
    <span
      className="usage-meter"
      role="meter"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      data-warn={warn ? 'true' : undefined}
      data-inline={inline ? 'true' : undefined}
    >
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </span>
  )
}

function sourceFromWindow(): UsageSource | null {
  const usage = window.maru?.usage
  if (!usage) return null
  return {
    async list(refresh) {
      try {
        const result = await usage.list(refresh)
        if (result.ok) return { ok: true, list: result.list }
        return { ok: false, reason: result.reason || "Couldn't read usage" }
      } catch {
        return { ok: false, reason: "Couldn't read usage" }
      }
    },
  }
}
