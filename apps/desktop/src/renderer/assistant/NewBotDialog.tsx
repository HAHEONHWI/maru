import * as Dialog from '@radix-ui/react-dialog'
import { useRef, useState } from 'react'
import {
  AVATAR_COLOR_COUNT,
  AVATAR_IDS,
  AVATAR_LABELS,
  avatarColor,
  DISPLAY_NAME_MAX,
  type AvatarId,
} from '../../shared/agent-appearance'
import { agentAppearanceStore } from './agentAppearance'
import { AvatarPreview } from './Avatar'
import { useAssistant, usePortalContainer } from './context'
import { IconButton } from './ui'

type Props = {
  onClose(): void
}

/** Cancel and Close keep their own Enter activation. Every other Enter creates. */
function isDismissControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-dismiss]') !== null
}

export function NewBotDialog({ onClose }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const nameRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const [name, setName] = useState('')
  const [avatarId, setAvatarId] = useState<AvatarId>(AVATAR_IDS[0])
  const [colorSlot, setColorSlot] = useState(1)
  const [busy, setBusy] = useState(false)

  const canSubmit = name.trim().length > 0 && !busy

  const submit = () => {
    const trimmedName = name.trim()
    if (!trimmedName || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const appearance = { avatarId, colorSlot }
    // Close immediately; the store shows a dimmed placeholder until the Gateway id arrives.
    onClose()
    void store.createAgent({ name: trimmedName }).then(async (result) => {
      if (!result.ok) return
      await agentAppearanceStore.set(result.agentId, appearance)
      store.dispatch({ type: 'select-agent', agentId: result.agentId })
    })
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content
            className="edit-agent new-bot-dialog"
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              nameRef.current?.focus()
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              if (isDismissControl(event.target)) return
              // An empty name leaves Enter on a shape or swatch so that control can activate.
              if (name.trim().length === 0) return
              event.preventDefault()
              submit()
            }}
          >
            <header className="new-bot-header">
              <Dialog.Title className="edit-agent-title">New bot</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton
                  label="Close"
                  icon="close"
                  iconSize={16}
                  data-dismiss=""
                  disabled={busy}
                />
              </Dialog.Close>
            </header>
            <form
              className="new-bot-form"
              onSubmit={(event) => {
                event.preventDefault()
                submit()
              }}
            >
              <div className="new-bot-body">
                <div className="new-bot-preview">
                  <AvatarPreview avatarId={avatarId} colorSlot={colorSlot} size="xl" />
                </div>
                <label className="new-bot-name-field">
                  <span className="sr-only">Name</span>
                  <input
                    ref={nameRef}
                    className="edit-agent-input new-bot-name"
                    value={name}
                    maxLength={DISPLAY_NAME_MAX}
                    placeholder="Name your bot"
                    disabled={busy}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>

                <fieldset
                  className="new-bot-shapes"
                  role="radiogroup"
                  aria-label="Avatar"
                  disabled={busy}
                >
                  {AVATAR_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="new-bot-shape"
                      role="radio"
                      aria-checked={avatarId === id}
                      aria-label={AVATAR_LABELS[id]}
                      data-selected={avatarId === id || undefined}
                      onClick={() => setAvatarId(id)}
                    >
                      <AvatarPreview avatarId={id} colorSlot={colorSlot} size="md" />
                    </button>
                  ))}
                </fieldset>

                <fieldset
                  className="new-bot-colors"
                  role="radiogroup"
                  aria-label="Color"
                  disabled={busy}
                >
                  {Array.from({ length: AVATAR_COLOR_COUNT }, (_, index) => {
                    const slot = index + 1
                    return (
                      <button
                        key={slot}
                        type="button"
                        className="new-bot-color"
                        role="radio"
                        aria-checked={colorSlot === slot}
                        aria-label={`Color ${String(slot)}`}
                        data-selected={colorSlot === slot || undefined}
                        style={{ background: avatarColor(slot).body }}
                        onClick={() => setColorSlot(slot)}
                      />
                    )
                  })}
                </fieldset>
              </div>

              <div className="new-bot-actions">
                <Dialog.Close asChild>
                  <button type="button" className="text-button" data-dismiss="" disabled={busy}>
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="text-button"
                  data-variant="primary"
                  disabled={!canSubmit}
                >
                  {busy ? 'Creating…' : 'Create'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
