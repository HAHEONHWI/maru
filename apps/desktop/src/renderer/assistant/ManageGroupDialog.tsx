import * as Dialog from '@radix-ui/react-dialog'
import { useMemo, useState } from 'react'
import type { Agent } from '../../shared/assistant'
import type { BotGroup } from '../../shared/groups'
import { MAX_GROUP_MEMBERS, MIN_GROUP_MEMBERS } from '../../shared/groups'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, usePortalContainer } from './context'
import { deleteBotGroup, loadBotGroups, saveBotGroups, updateBotGroup } from './groups'
import { runOptimisticMutation } from './optimisticMutation'

type Mode = 'edit' | 'delete'

type Props = {
  group: BotGroup
  agents: readonly Agent[]
  mode: Mode
  onClose(): void
  onChanged(): void
  onDeleted(): void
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

export function ManageGroupDialog({ group, agents, mode, onClose, onChanged, onDeleted }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const [name, setName] = useState(group.name)
  const [selected, setSelected] = useState<string[]>(group.memberIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const coordinator = useMemo(
    () => agents.find((agent) => agent.id === group.coordinatorId) ?? null,
    [agents, group.coordinatorId],
  )
  const others = agents.filter((agent) => agent.id !== group.coordinatorId)
  const memberCount = selected.length
  const canSave =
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
      if (id === group.coordinatorId) return current
      return current.filter((member) => member !== id)
    })
  }

  const save = () => {
    if (!canSave) return
    setBusy(true)
    setError(null)
    const previous = { ...group }
    const updated = updateBotGroup(group.id, { name: name.trim(), memberIds: selected })
    if (!updated) {
      setBusy(false)
      setError(`Keep ${String(MIN_GROUP_MEMBERS)}–${String(MAX_GROUP_MEMBERS)} members.`)
      return
    }
    onChanged()
    onClose()
    if (updated.name === previous.name) return
    void runOptimisticMutation({
      failureLabel: `Couldn't rename ${previous.name}`,
      apply() {
        return previous
      },
      rollback(snapshot) {
        updateBotGroup(snapshot.id, { name: snapshot.name, memberIds: snapshot.memberIds })
        onChanged()
      },
      commit: () => store.setSessionLabel(group.sessionKey, updated.name),
    })
  }

  const confirmDelete = () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const snapshot = { ...group }
    deleteBotGroup(group.id)
    onDeleted()
    onClose()
    void runOptimisticMutation({
      failureLabel: `Couldn't delete ${snapshot.name}`,
      apply() {
        return snapshot
      },
      rollback(previous) {
        const existing = loadBotGroups()
        if (!existing.some((row) => row.id === previous.id)) {
          saveBotGroups([...existing, previous])
        }
        onChanged()
      },
      commit: () => store.deleteGroupSession(snapshot.sessionKey),
    })
  }

  if (mode === 'delete') {
    return (
      <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
        <Dialog.Portal container={container}>
          <Dialog.Overlay className="scrim" data-align="center">
            <Dialog.Content className="memory-dialog" aria-describedby={undefined}>
              <Dialog.Title className="memory-dialog-title">Delete {group.name}?</Dialog.Title>
              <Dialog.Description className="memory-dialog-description">
                This removes the group session on the Gateway and clears Maru&apos;s member list.
                Each bot keeps its own conversation and memory.
              </Dialog.Description>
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
                  data-variant="danger"
                  onClick={confirmDelete}
                >
                  Delete group
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    )
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog group-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">Edit group</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              Rename the room or change members. The coordinator stays in the group.
            </Dialog.Description>
            <label className="group-field">
              <span className="group-field-label">Name</span>
              <input
                className="text-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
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
              <button type="button" className="text-button" disabled={!canSave} onClick={save}>
                Save
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
