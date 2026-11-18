import * as Dialog from '@radix-ui/react-dialog'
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
import { createGroupOptimistic, GROUP_MEMBERS_HINT } from './groupMutations'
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
}: {
  agent: Agent
  checked: boolean
  disabled: boolean
  locked: boolean
  onChange(next: boolean): void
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
        {locked && <span className="group-member-note">Coordinator</span>}
      </span>
    </label>
  )
}

export function NewGroupDialog({ agents: roster, connected, onClose }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  // Create-bot placeholders (`pending:…`) have no Gateway id yet and cannot join a group.
  const agents = useMemo(() => roster.filter((agent) => !agent.id.startsWith('pending:')), [roster])
  const coordinator = useMemo(
    () => agents.find((agent) => agent.isDefault) ?? agents[0] ?? null,
    [agents],
  )
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>(() => (coordinator ? [coordinator.id] : []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [policyNotice, setPolicyNotice] = useState<{
    policy: AgentToAgentPolicy | null
    error: string | null
  } | null>(null)

  const others = agents.filter((agent) => agent.id !== coordinator?.id)
  const memberCount = selected.length
  const blocker = !connected
    ? 'Connect to the Gateway to create a group.'
    : agents.length < MIN_GROUP_MEMBERS
      ? `A group needs at least ${String(MIN_GROUP_MEMBERS)} bots. Create another bot first.`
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
            <Dialog.Title className="memory-dialog-title">New group</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              The default bot coordinates the room. Pick {String(MIN_GROUP_MEMBERS)}–
              {String(MAX_GROUP_MEMBERS)} bots total.
            </Dialog.Description>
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
                {busy ? 'Creating…' : 'Create group'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
