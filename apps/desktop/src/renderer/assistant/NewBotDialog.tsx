import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import {
  AVATAR_COLOR_COUNT,
  AVATAR_IDS,
  AVATAR_LABELS,
  DISPLAY_NAME_MAX,
  type AvatarId,
} from '../../shared/agent-appearance'
import type { ModelOption } from '../../shared/session-settings'
import { agentAppearanceStore } from './agentAppearance'
import { AvatarPreview } from './Avatar'
import { useAssistant, useAssistantState, usePortalContainer } from './context'

type Props = {
  onClose(): void
}

export function NewBotDialog({ onClose }: Props) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const container = usePortalContainer()
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [avatarId, setAvatarId] = useState<AvatarId>(AVATAR_IDS[0])
  const [colorSlot, setColorSlot] = useState(1)
  const [model, setModel] = useState('')
  const [instructions, setInstructions] = useState('')
  const [models, setModels] = useState<ModelOption[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connected = state.index.connection.kind === 'connected'
  const seedAgentId =
    state.index.agents.find((agent) => agent.isDefault)?.id ?? state.index.agents[0]?.id ?? 'main'

  useEffect(() => {
    if (!connected) return
    let cancelled = false
    store.controls({ agentId: seedAgentId, sessionKey: null }).then(
      (view) => {
        if (!cancelled) {
          setModels(view.models.filter((option) => !option.unavailable))
        }
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [connected, seedAgentId, store])

  const canSubmit = name.trim().length > 0 && !busy

  const submit = async () => {
    const trimmedName = name.trim()
    if (!trimmedName || busy) return
    setBusy(true)
    setError(null)
    const result = await store.createAgent({
      name: trimmedName,
      title: title.trim() || null,
      model: model || null,
      instructions: instructions.trim() || null,
    })
    if (!result.ok) {
      setBusy(false)
      setError(result.error)
      return
    }
    await agentAppearanceStore.set(result.agentId, {
      avatarId,
      colorSlot,
    })
    store.dispatch({ type: 'select-agent', agentId: result.agentId })
    setBusy(false)
    onClose()
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="edit-agent new-bot-dialog" aria-describedby={undefined}>
            <Dialog.Title className="edit-agent-title">New bot</Dialog.Title>
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void submit()
              }}
            >
              <div className="edit-agent-preview">
                <AvatarPreview avatarId={avatarId} colorSlot={colorSlot} size="xl" />
                <div className="edit-agent-field">
                  <label className="edit-agent-field">
                    <span className="edit-agent-label">Name</span>
                    <input
                      className="edit-agent-input"
                      value={name}
                      maxLength={DISPLAY_NAME_MAX}
                      placeholder="Research"
                      disabled={busy}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="new-bot-fields">
                <label className="edit-agent-field">
                  <span className="edit-agent-label">Title / role</span>
                  <input
                    className="edit-agent-input"
                    value={title}
                    maxLength={80}
                    placeholder="Literature review & synthesis"
                    disabled={busy}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </label>

                <label className="edit-agent-field">
                  <span className="edit-agent-label">Model</span>
                  <select
                    className="edit-agent-input"
                    value={model}
                    disabled={busy}
                    onChange={(event) => setModel(event.target.value)}
                  >
                    <option value="">Gateway default</option>
                    {models.map((option) => (
                      <option key={option.ref} value={option.ref}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="edit-agent-field">
                  <span className="edit-agent-label">Starting instructions</span>
                  <textarea
                    className="edit-agent-input new-bot-instructions"
                    rows={3}
                    value={instructions}
                    placeholder="Optional focus, tone, or rules for this bot…"
                    disabled={busy}
                    onChange={(event) => setInstructions(event.target.value)}
                  />
                </label>
              </div>

              <fieldset className="edit-agent-fieldset" disabled={busy}>
                <legend className="edit-agent-label">Avatar</legend>
                <div className="edit-agent-avatars" role="radiogroup" aria-label="Avatar">
                  {AVATAR_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="edit-agent-avatar-choice"
                      role="radio"
                      aria-checked={avatarId === id}
                      aria-label={AVATAR_LABELS[id]}
                      data-selected={avatarId === id || undefined}
                      onClick={() => setAvatarId(id)}
                    >
                      <AvatarPreview avatarId={id} colorSlot={colorSlot} size="md" />
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset className="edit-agent-fieldset" disabled={busy}>
                <legend className="edit-agent-label">Color</legend>
                <div className="edit-agent-colors" role="radiogroup" aria-label="Color">
                  {Array.from({ length: AVATAR_COLOR_COUNT }, (_, index) => {
                    const slot = index + 1
                    return (
                      <button
                        key={slot}
                        type="button"
                        className="edit-agent-color-choice"
                        role="radio"
                        aria-checked={colorSlot === slot}
                        aria-label={`Color ${String(slot)}`}
                        data-selected={colorSlot === slot || undefined}
                        style={{ background: `var(--avatar-${String(slot)})` }}
                        onClick={() => setColorSlot(slot)}
                      />
                    )
                  })}
                </div>
              </fieldset>

              {error && (
                <p className="memory-dialog-description" data-tone="danger" role="alert">
                  {error}
                </p>
              )}

              <div className="edit-agent-actions">
                <span className="edit-agent-actions-spacer" />
                <Dialog.Close asChild>
                  <button type="button" className="text-button" disabled={busy}>
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="text-button"
                  data-variant="primary"
                  disabled={!canSubmit}
                >
                  {busy ? 'Creating…' : 'Create bot'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
