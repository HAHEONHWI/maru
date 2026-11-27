import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState } from 'react'
import {
  AVATAR_COLOR_COUNT,
  AVATAR_IDS,
  AVATAR_LABELS,
  avatarColor,
  DISPLAY_NAME_MAX,
  type AvatarId,
} from '../../shared/agent-appearance'
import { botTemplateText, type BotTemplateView } from '../../shared/bot-templates'
import { NO_NEW_BOT_MODELS, type NewBotModels } from '../../shared/model-chains'
import { agentAppearanceStore } from './agentAppearance'
import { AvatarPreview } from './Avatar'
import { ChoiceMenu } from './ChatControls'
import { useAssistant, usePortalContainer } from './context'
import { IconButton } from './ui'
import { useT } from '../i18n'

type Props = {
  onClose(): void
  initialTemplate?: string
}

function isDismissControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-dismiss]') !== null
}

export function NewBotDialog({ onClose, initialTemplate }: Props) {
  const t = useT()
  const { store } = useAssistant()
  const container = usePortalContainer()
  const nameRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const [name, setName] = useState('')
  const [avatarId, setAvatarId] = useState<AvatarId>(AVATAR_IDS[0])
  const [colorSlot, setColorSlot] = useState(1)
  const [busy, setBusy] = useState(false)
  const [templates, setTemplates] = useState<readonly BotTemplateView[]>([])
  const [templateId, setTemplateId] = useState<string | null>(null)
  const nameTypedRef = useRef(false)
  const [models, setModels] = useState<NewBotModels>(NO_NEW_BOT_MODELS)
  const [model, setModel] = useState<string | null>(null)
  const modelPickedRef = useRef(false)

  useEffect(() => {
    let live = true
    void store.newBotModels().then((next) => {
      if (!live) return
      setModels(next)
      if (!modelPickedRef.current) setModel(next.suggested)
    })
    return () => {
      live = false
    }
  }, [store])

  const usableModels = models.options.filter((option) => option.unavailable === null)
  const needsModel = usableModels.length > 0 && model === null

  useEffect(() => {
    let live = true
    void store.botTemplates().then((list) => {
      if (!live) return
      setTemplates(list)
      const first = list.find((template) => template.id === initialTemplate)
      if (!first) return
      setTemplateId(first.id)
      if (!nameTypedRef.current) setName(botTemplateText(first).name)
    })
    return () => {
      live = false
    }
  }, [store, initialTemplate])

  const template = templates.find((entry) => entry.id === templateId) ?? null

  const pickTemplate = (next: BotTemplateView | null) => {
    setTemplateId(next?.id ?? null)
    if (nameTypedRef.current) return
    setName(next ? botTemplateText(next).name : '')
  }

  const canSubmit = name.trim().length > 0 && !busy && !needsModel

  const submit = () => {
    const trimmedName = name.trim()
    if (!trimmedName || busyRef.current || needsModel) return
    busyRef.current = true
    setBusy(true)
    const appearance = { avatarId, colorSlot }
    onClose()
    const input = {
      name: trimmedName,
      ...(template ? { title: template.role, template: template.id } : {}),
      ...(model ? { model } : {}),
      greet: true,
    }
    void store.createAgent(input).then(async (result) => {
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
              if (name.trim().length === 0) return
              event.preventDefault()
              submit()
            }}
          >
            <header className="new-bot-header">
              <Dialog.Title className="edit-agent-title">{t('sidebar.newBot')}</Dialog.Title>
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
                submit()
              }}
            >
              <div className="new-bot-body">
                <div className="new-bot-preview">
                  <AvatarPreview avatarId={avatarId} colorSlot={colorSlot} size="xl" />
                </div>
                <label className="new-bot-name-field">
                  <span className="sr-only">{t('sidebar.newBot.name')}</span>
                  <input
                    ref={nameRef}
                    className="edit-agent-input new-bot-name"
                    value={name}
                    maxLength={DISPLAY_NAME_MAX}
                    placeholder={t('sidebar.newBot.namePlaceholder')}
                    disabled={busy}
                    onChange={(event) => {
                      nameTypedRef.current = event.target.value !== ''
                      setName(event.target.value)
                    }}
                  />
                </label>

                {templates.length > 0 ? (
                  <div className="new-bot-start">
                    <fieldset
                      className="new-bot-templates"
                      role="radiogroup"
                      aria-label={t('sidebar.newBot.startFrom')}
                      disabled={busy}
                    >
                      <button
                        type="button"
                        className="new-bot-template"
                        role="radio"
                        aria-checked={template === null}
                        data-selected={template === null || undefined}
                        onClick={() => pickTemplate(null)}
                      >
                        {t('sidebar.newBot.blank')}
                      </button>
                      {templates.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          className="new-bot-template"
                          role="radio"
                          aria-checked={template?.id === entry.id}
                          data-selected={template?.id === entry.id || undefined}
                          onClick={() => pickTemplate(entry)}
                        >
                          {botTemplateText(entry).name}
                        </button>
                      ))}
                    </fieldset>
                    <p className="new-bot-template-note">
                      {template
                        ? botTemplateText(template).description
                        : t('sidebar.newBot.blankNote')}
                    </p>
                  </div>
                ) : null}

                {models.options.length > 0 ? (
                  <div className="new-bot-model">
                    <span className="new-bot-model-label">{t('sidebar.newBot.model')}</span>
                    <ChoiceMenu
                      name={t('sidebar.newBot.modelFor')}
                      text={
                        models.options.find((option) => option.ref === model)?.name ??
                        t('sidebar.newBot.pickModel')
                      }
                      tone={needsModel ? 'warning' : undefined}
                      availability={
                        usableModels.length > 0
                          ? { ok: true }
                          : {
                              ok: false,
                              reason: t('sidebar.newBot.noModelAccount'),
                            }
                      }
                      items={models.options.map((option) => ({
                        id: option.ref,
                        label: option.name,
                        disabledReason: option.unavailable,
                        ...(option.group ? { group: option.group } : {}),
                      }))}
                      value={model ?? ''}
                      align="end"
                      side="bottom"
                      onSelect={(ref) => {
                        modelPickedRef.current = true
                        setModel(ref)
                      }}
                    />
                  </div>
                ) : null}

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
                      onClick={() => setAvatarId(id)}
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
                        onClick={() => setColorSlot(slot)}
                      />
                    )
                  })}
                </fieldset>
              </div>

              <div className="new-bot-actions">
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
                  {busy ? t('sidebar.newBot.creating') : t('common.create')}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
