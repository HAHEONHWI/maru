import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import {
  AVATAR_COLOR_COUNT,
  AVATAR_IDS,
  AVATAR_LABELS,
  avatarColor,
  DISPLAY_NAME_MAX,
  defaultAvatarId,
  defaultColorSlot,
  resolveAgentAppearance,
  type AvatarId,
  type AgentAppearanceOverride,
} from '../../shared/agent-appearance'
import type { Agent } from '../../shared/assistant'
import { agentAppearanceStore } from './agentAppearance'
import { AvatarPreview } from './Avatar'
import { useAssistant, usePortalContainer } from './context'
import { useT } from '../i18n'

type Props = {
  agent: Agent
  onClose(): void
}

export function EditAgentDialog({ agent, onClose }: Props) {
  const t = useT()
  const container = usePortalContainer()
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
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="edit-agent" aria-describedby={undefined}>
            <Dialog.Title className="edit-agent-title">{t('sidebar.editAgent')}</Dialog.Title>
            <div className="edit-agent-preview">
              <AvatarPreview avatarId={avatarId} colorSlot={colorSlot} size="xl" />
              <label className="edit-agent-field">
                <span className="edit-agent-label">{t('sidebar.displayName')}</span>
                <input
                  className="edit-agent-input"
                  value={displayName}
                  maxLength={DISPLAY_NAME_MAX}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
              </label>
            </div>

            <fieldset className="edit-agent-fieldset">
              <legend className="edit-agent-label">{t('sidebar.avatar')}</legend>
              <div
                className="edit-agent-avatars"
                role="radiogroup"
                aria-label={t('sidebar.avatar')}
              >
                {AVATAR_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="edit-agent-avatar-choice"
                    role="radio"
                    aria-checked={avatarId === id}
                    aria-label={t(AVATAR_LABELS[id])}
                    data-selected={avatarId === id || undefined}
                    onClick={() => setAvatarId(id)}
                  >
                    <AvatarPreview avatarId={id} colorSlot={colorSlot} size="md" />
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="edit-agent-fieldset">
              <legend className="edit-agent-label">{t('sidebar.color')}</legend>
              <div className="edit-agent-colors" role="radiogroup" aria-label={t('sidebar.color')}>
                {Array.from({ length: AVATAR_COLOR_COUNT }, (_, index) => {
                  const slot = index + 1
                  return (
                    <button
                      key={slot}
                      type="button"
                      className="edit-agent-color-choice"
                      role="radio"
                      aria-checked={colorSlot === slot}
                      aria-label={t('sidebar.colorSlot', { slot })}
                      data-selected={colorSlot === slot || undefined}
                      style={{ background: avatarColor(slot).body }}
                      onClick={() => setColorSlot(slot)}
                    />
                  )
                })}
              </div>
            </fieldset>

            {error && (
              <p className="memory-dialog-description" data-tone="danger" role="alert">
                {t('sidebar.saveOnServerFailed', { error })}
              </p>
            )}

            <div className="edit-agent-actions">
              <button
                type="button"
                className="text-button"
                onClick={() => void reset()}
                disabled={saving}
              >
                {t('sidebar.reset')}
              </button>
              <span className="edit-agent-actions-spacer" />
              <Dialog.Close asChild>
                <button type="button" className="text-button" disabled={saving}>
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                onClick={() => void save()}
                disabled={saving}
              >
                {t('common.save')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
