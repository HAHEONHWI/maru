import * as Dialog from '@radix-ui/react-dialog'
import { useRef, type ReactNode } from 'react'
import {
  AVATAR_COLOR_COUNT,
  AVATAR_IDS,
  AVATAR_LABELS,
  avatarColor,
  DISPLAY_NAME_MAX,
  type AvatarId,
} from '../../shared/agent-appearance'
import { AvatarPreview } from './Avatar'
import { usePortalContainer } from './context'
import { IconButton } from './ui'
import { useT } from '../i18n'

type Props = {
  title: string
  nameLabel: string
  namePlaceholder: string
  name: string
  onNameChange(name: string): void
  avatarId: AvatarId
  onAvatarChange(avatarId: AvatarId): void
  colorSlot: number
  onColorChange(colorSlot: number): void
  busy: boolean
  canSubmit: boolean
  submitLabel: string
  onSubmit(): void
  onClose(): void
  children?: ReactNode
  notice?: ReactNode
  secondaryAction?: ReactNode
}

function isDismissControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-dismiss]') !== null
}

export function BotFormDialog({
  title,
  nameLabel,
  namePlaceholder,
  name,
  onNameChange,
  avatarId,
  onAvatarChange,
  colorSlot,
  onColorChange,
  busy,
  canSubmit,
  submitLabel,
  onSubmit,
  onClose,
  children,
  notice,
  secondaryAction,
}: Props) {
  const t = useT()
  const container = usePortalContainer()
  const nameRef = useRef<HTMLInputElement>(null)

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
              if (!canSubmit) return
              event.preventDefault()
              onSubmit()
            }}
          >
            <header className="new-bot-header">
              <Dialog.Title className="edit-agent-title">{title}</Dialog.Title>
              <Dialog.Close asChild>
                <IconButton
                  label={t('common.close')}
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
                if (canSubmit) onSubmit()
              }}
            >
              <div className="new-bot-body">
                <div className="new-bot-preview">
                  <AvatarPreview avatarId={avatarId} colorSlot={colorSlot} size="xl" />
                </div>
                <label className="new-bot-name-field">
                  <span className="sr-only">{nameLabel}</span>
                  <input
                    ref={nameRef}
                    className="edit-agent-input new-bot-name"
                    value={name}
                    maxLength={DISPLAY_NAME_MAX}
                    placeholder={namePlaceholder}
                    disabled={busy}
                    onChange={(event) => onNameChange(event.target.value)}
                  />
                </label>

                {children}

                <fieldset
                  className="new-bot-shapes"
                  role="radiogroup"
                  aria-label={t('sidebar.avatar')}
                  disabled={busy}
                >
                  {AVATAR_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="new-bot-shape"
                      role="radio"
                      aria-checked={avatarId === id}
                      aria-label={t(AVATAR_LABELS[id])}
                      data-selected={avatarId === id || undefined}
                      onClick={() => onAvatarChange(id)}
                    >
                      <AvatarPreview avatarId={id} colorSlot={colorSlot} size="md" />
                    </button>
                  ))}
                </fieldset>

                <fieldset
                  className="new-bot-colors"
                  role="radiogroup"
                  aria-label={t('sidebar.color')}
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
                        aria-label={t('sidebar.colorSlot', { slot })}
                        data-selected={colorSlot === slot || undefined}
                        style={{ background: avatarColor(slot).body }}
                        onClick={() => onColorChange(slot)}
                      />
                    )
                  })}
                </fieldset>

                {notice}
              </div>

              <div className="new-bot-actions">
                {secondaryAction ? (
                  <>
                    {secondaryAction}
                    <span className="edit-agent-actions-spacer" />
                  </>
                ) : null}
                <Dialog.Close asChild>
                  <button type="button" className="text-button" data-dismiss="" disabled={busy}>
                    {t('common.cancel')}
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  className="text-button"
                  data-variant="primary"
                  disabled={!canSubmit}
                >
                  {submitLabel}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
