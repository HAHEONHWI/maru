import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useMemo, useState } from 'react'
import type { Agent } from '../../shared/assistant'
import {
  MAX_GROUP_MEMBERS,
  MIN_GROUP_MEMBERS,
  normalizeGroupMembers,
  type AgentToAgentPolicy,
  type AgentToAgentPolicyResult,
} from '../../shared/groups'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, usePortalContainer } from './context'
import { createGroupOptimistic, createTeamOptimistic, GROUP_MEMBERS_HINT } from './groupMutations'
import { AgentToAgentNotice } from './AgentToAgentNotice'

type Props = {
  agents: readonly Agent[]
  /** False while the Gateway is not connected; the dialog explains and Create stays off. */
  connected: boolean
  onClose(): void
}

function MemberToggle({
  agent,
  checked,
  disabled,
  locked,
  onChange,
  note = 'Coordinator',
}: {
  agent: Agent
  checked: boolean
  disabled: boolean
  locked: boolean
  onChange(next: boolean): void
  note?: string
}) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  return (
    <label className="group-member-row" data-locked={locked || undefined}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled || locked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <AgentAvatar id={agent.id} name={agent.name} size="sm" />
      <span className="group-member-meta">
        <span className="group-member-name">{appearance.displayName}</span>
        {agent.title && <span className="group-member-title">{agent.title}</span>}
        {locked && <span className="group-member-note">{note}</span>}
      </span>
    </label>
  )
}

export function NewGroupDialog({ agents: roster, connected, onClose }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  // Create-bot placeholders (`pending:…`) have no Gateway id yet and cannot join a group.
  const ready = useMemo(() => roster.filter((agent) => !agent.id.startsWith('pending:')), [roster])
  const serverBots = useMemo(
    () => ready.filter((agent) => agent.backend === 'maru-server'),
    [ready],
  )
  const gatewayBots = useMemo(
    () => ready.filter((agent) => agent.backend !== 'maru-server'),
    [ready],
  )
  const [where, setWhere] = useState<'gateway' | 'server'>(() =>
    gatewayBots.length === 0 && serverBots.length > 0 ? 'server' : 'gateway',
  )
  const onServer = where === 'server'
  const agents = onServer ? serverBots : serverBots.length > 0 ? gatewayBots : ready
  const [leaderId, setLeaderId] = useState<string | null>(() => serverBots[0]?.id ?? null)
  const coordinator = onServer
    ? (agents.find((agent) => agent.id === leaderId) ?? agents[0] ?? null)
    : (agents.find((agent) => agent.isDefault) ?? agents[0] ?? null)
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>(() => (coordinator ? [coordinator.id] : []))
  const pick = (next: 'gateway' | 'server') => {
    if (next === where) return
    const pool = next === 'server' ? serverBots : gatewayBots
    const lead = next === 'server' ? pool[0] : (pool.find((agent) => agent.isDefault) ?? pool[0])
    setWhere(next)
    setLeaderId(next === 'server' ? (lead?.id ?? null) : leaderId)
    setSelected(lead ? [lead.id] : [])
    setError(null)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [policyNotice, setPolicyNotice] = useState<{
    policy: AgentToAgentPolicy | null
    error: string | null
  } | null>(null)

  const others = agents.filter((agent) => agent.id !== coordinator?.id)
  const memberCount = selected.length
  const blocker =
    !onServer && !connected
      ? 'Connect to the Gateway to create a team.'
      : agents.length < MIN_GROUP_MEMBERS
        ? `A team needs at least ${String(MIN_GROUP_MEMBERS)} bots. Create another bot first.`
        : null
  const canSubmit =
    !blocker &&
    !!coordinator &&
    name.trim() !== '' &&
    memberCount >= MIN_GROUP_MEMBERS &&
    memberCount <= MAX_GROUP_MEMBERS &&
    !busy

  const toggle = (id: string, next: boolean) => {
    setSelected((current) => {
      if (next) {
        if (current.includes(id) || current.length >= MAX_GROUP_MEMBERS) return current
        return [...current, id]
      }
      if (id === coordinator?.id) return current
      return current.filter((member) => member !== id)
    })
  }

  const submit = async () => {
    if (!canSubmit || !coordinator) return
    if (onServer) {
      const draft = { name: name.trim(), coordinatorId: coordinator.id, memberIds: selected }
      if (!normalizeGroupMembers(draft.coordinatorId, draft.memberIds)) {
        setError(GROUP_MEMBERS_HINT)
        return
      }
      onClose()
      void createTeamOptimistic(store, draft)
      return
    }
    setBusy(true)
    setError(null)
    let policyResult: AgentToAgentPolicyResult
    try {
      policyResult = await store.agentToAgentPolicy()
    } catch (cause) {
      policyResult = { ok: false, error: cause instanceof Error ? cause.message : String(cause) }
    }
    // Only an explicit "off" stops here. An unreadable policy (no config.get or
    // operator.read) does not: the Gateway default is on, and a real refusal still
    // comes back as a rollback toast.
    if (policyResult.ok && !policyResult.policy.enabled) {
      setBusy(false)
      setPolicyNotice({ policy: policyResult.policy, error: null })
      return
    }
    const draft = { name: name.trim(), coordinatorId: coordinator.id, memberIds: selected }
    if (!normalizeGroupMembers(draft.coordinatorId, draft.memberIds)) {
      setBusy(false)
      setError(GROUP_MEMBERS_HINT)
      return
    }
    // Close at once; the row shows dimmed until the Gateway session exists (spec 0023).
    onClose()
    void createGroupOptimistic(store, draft)
  }

  if (policyNotice) {
    return (
      <AgentToAgentNotice
        policy={policyNotice.policy}
        error={policyNotice.error}
        onClose={() => setPolicyNotice(null)}
        onEnabled={() => void submit()}
      />
    )
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog group-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">New team</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              {onServer
                ? 'The leader answers posts that name no bot. '
                : 'The default bot coordinates the room. '}
              Pick {String(MIN_GROUP_MEMBERS)}–{String(MAX_GROUP_MEMBERS)} bots total.
            </Dialog.Description>
            {serverBots.length > 0 && gatewayBots.length > 0 && (
              <RadioGroup.Root
                className="segmented"
                aria-label="Team backend"
                orientation="horizontal"
                value={where}
                onValueChange={(value) => pick(value === 'server' ? 'server' : 'gateway')}
              >
                <RadioGroup.Item value="gateway" className="segment" disabled={busy}>
                  Gateway
                </RadioGroup.Item>
                <RadioGroup.Item value="server" className="segment" disabled={busy}>
                  Maru Server
                </RadioGroup.Item>
              </RadioGroup.Root>
            )}
            <label className="group-field">
              <span className="group-field-label">Name</span>
              <input
                className="text-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Research desk"
                maxLength={80}
              />
            </label>
            <fieldset className="group-members" disabled={busy}>
              <legend className="group-field-label">
                Members ({String(memberCount)}/{String(MAX_GROUP_MEMBERS)})
              </legend>
              {coordinator && (
                <MemberToggle
                  agent={coordinator}
                  checked
                  disabled={busy}
                  locked
                  onChange={() => undefined}
                  {...(onServer ? { note: 'Leader' } : {})}
                />
              )}
              {others.map((agent) => {
                const checked = selected.includes(agent.id)
                const atCap = !checked && memberCount >= MAX_GROUP_MEMBERS
                return (
                  <MemberToggle
                    key={agent.id}
                    agent={agent}
                    checked={checked}
                    disabled={busy || atCap}
                    locked={false}
                    onChange={(next) => toggle(agent.id, next)}
                  />
                )
              })}
            </fieldset>
            {onServer && selected.length > 1 && (
              <RadioGroup.Root
                className="segmented"
                aria-label="Team leader"
                orientation="horizontal"
                value={coordinator?.id ?? ''}
                onValueChange={(value) => setLeaderId(value)}
              >
                {selected.map((id) => (
                  <RadioGroup.Item key={id} value={id} className="segment" disabled={busy}>
                    {agents.find((agent) => agent.id === id)?.name ?? id}
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
            )}
            {blocker && (
              <p className="memory-dialog-description" data-tone="danger" role="status">
                {blocker}
              </p>
            )}
            {error && (
              <p className="memory-dialog-description" data-tone="danger" role="alert">
                {error}
              </p>
            )}
            <div className="memory-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button" disabled={busy}>
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                disabled={!canSubmit}
                onClick={() => void submit()}
              >
                {busy ? 'Creating…' : 'Create team'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
