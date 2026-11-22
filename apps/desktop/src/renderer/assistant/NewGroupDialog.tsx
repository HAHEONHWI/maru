import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useMemo, useState } from 'react'
import type { Agent } from '../../shared/assistant'
import { MAX_GROUP_MEMBERS, MIN_GROUP_MEMBERS, normalizeGroupMembers } from '../../shared/groups'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, usePortalContainer } from './context'
import { createTeamOptimistic, GROUP_MEMBERS_HINT } from './groupMutations'

type Props = {
  agents: readonly Agent[]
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

export function NewGroupDialog({ agents: roster, onClose }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const agents = useMemo(() => roster.filter((agent) => !agent.id.startsWith('pending:')), [roster])
  const [leaderId, setLeaderId] = useState<string | null>(() => agents[0]?.id ?? null)
  const coordinator = agents.find((agent) => agent.id === leaderId) ?? agents[0] ?? null
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>(() => (coordinator ? [coordinator.id] : []))
  const [error, setError] = useState<string | null>(null)

  const others = agents.filter((agent) => agent.id !== coordinator?.id)
  const memberCount = selected.length
  const blocker =
    agents.length < MIN_GROUP_MEMBERS
      ? `A team needs at least ${String(MIN_GROUP_MEMBERS)} bots. Create another bot first.`
      : null
  const canSubmit =
    !blocker &&
    !!coordinator &&
    name.trim() !== '' &&
    memberCount >= MIN_GROUP_MEMBERS &&
    memberCount <= MAX_GROUP_MEMBERS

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

  const submit = () => {
    if (!canSubmit || !coordinator) return
    const draft = { name: name.trim(), coordinatorId: coordinator.id, memberIds: selected }
    if (!normalizeGroupMembers(draft.coordinatorId, draft.memberIds)) {
      setError(GROUP_MEMBERS_HINT)
      return
    }
    onClose()
    void createTeamOptimistic(store, draft)
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog group-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">New team</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              The leader answers posts that name no bot. Pick {String(MIN_GROUP_MEMBERS)}–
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
            <fieldset className="group-members">
              <legend className="group-field-label">
                Members ({String(memberCount)}/{String(MAX_GROUP_MEMBERS)})
              </legend>
              {coordinator && (
                <MemberToggle
                  agent={coordinator}
                  checked
                  disabled={false}
                  locked
                  onChange={() => undefined}
                  note="Leader"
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
                    disabled={atCap}
                    locked={false}
                    onChange={(next) => toggle(agent.id, next)}
                  />
                )
              })}
            </fieldset>
            {selected.length > 1 && (
              <RadioGroup.Root
                className="segmented"
                aria-label="Team leader"
                orientation="horizontal"
                value={coordinator?.id ?? ''}
                onValueChange={(value) => setLeaderId(value)}
              >
                {selected.map((id) => (
                  <RadioGroup.Item key={id} value={id} className="segment">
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
                <button type="button" className="text-button">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                disabled={!canSubmit}
                onClick={submit}
              >
                Create team
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
