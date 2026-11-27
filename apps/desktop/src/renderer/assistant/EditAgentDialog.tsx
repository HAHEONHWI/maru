import { useState } from 'react'
import {
  defaultAvatarId,
  defaultColorSlot,
  resolveAgentAppearance,
  type AvatarId,
  type AgentAppearanceOverride,
} from '../../shared/agent-appearance'
import type { Agent } from '../../shared/assistant'
import { agentAppearanceStore } from './agentAppearance'
import { BotFormDialog } from './BotFormDialog'
import { useAssistant } from './context'
import { useT } from '../i18n'

type Props = {
  agent: Agent
  onClose(): void
}

export function EditAgentDialog({ agent, onClose }: Props) {
  const t = useT()
  const { serverSettings = null } = useAssistant()
  const server = serverSettings
  const initial = resolveAgentAppearance(
    agent.id,
    agent.name,
    agentAppearanceStore.getMap()[agent.id],
  )
  const [displayName, setDisplayName] = useState(initial.displayName)
  const [avatarId, setAvatarId] = useState<AvatarId>(initial.avatarId)
  const [colorSlot, setColorSlot] = useState(initial.colorSlot)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const saveOnServer = async (
    api: NonNullable<typeof server>,
    edit: { name: string; avatarId: AvatarId; colorSlot: number },
  ) => {
    setSaving(true)
    setError(null)
    const result = await api.updateBot({ id: agent.id, ...edit })
    if (result.ok) await agentAppearanceStore.set(agent.id, null)
    else setError(result.error)
    setSaving(false)
    return result.ok
  }

  const save = async () => {
    const trimmed = displayName.trim()
    if (server) {
      if (await saveOnServer(server, { name: trimmed || agent.name, avatarId, colorSlot }))
        onClose()
      return
    }
    setSaving(true)
    const override: AgentAppearanceOverride = {
      avatarId,
      colorSlot,
      ...(trimmed && trimmed !== agent.name ? { displayName: trimmed } : {}),
    }
    const defaults =
      avatarId === defaultAvatarId(agent.id) &&
      colorSlot === defaultColorSlot(agent.id) &&
      (!trimmed || trimmed === agent.name)
    await agentAppearanceStore.set(agent.id, defaults ? null : override)
    setSaving(false)
    onClose()
  }

  const reset = async () => {
    const defaults = {
      name: agent.name,
      avatarId: defaultAvatarId(agent.id),
      colorSlot: defaultColorSlot(agent.id),
    }
    if (server) {
      if (!(await saveOnServer(server, defaults))) return
    } else {
      setSaving(true)
      await agentAppearanceStore.set(agent.id, null)
      setSaving(false)
    }
    setDisplayName(defaults.name)
    setAvatarId(defaults.avatarId)
    setColorSlot(defaults.colorSlot)
  }

  return (
    <BotFormDialog
      title={t('sidebar.editAgent')}
      nameLabel={t('sidebar.displayName')}
      namePlaceholder={agent.name}
      name={displayName}
      onNameChange={setDisplayName}
      avatarId={avatarId}
      onAvatarChange={setAvatarId}
      colorSlot={colorSlot}
      onColorChange={setColorSlot}
      busy={saving}
      canSubmit={!saving}
      submitLabel={t('common.save')}
      onSubmit={() => void save()}
      onClose={onClose}
      notice={
        error ? (
          <p className="memory-dialog-description" data-tone="danger" role="alert">
            {t('sidebar.saveOnServerFailed', { error })}
          </p>
        ) : null
      }
      secondaryAction={
        <button
          type="button"
          className="text-button"
          onClick={() => void reset()}
          disabled={saving}
        >
          {t('sidebar.reset')}
        </button>
      }
    />
  )
}
