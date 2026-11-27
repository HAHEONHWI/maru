import { useEffect, useRef, useState } from 'react'
import { AVATAR_IDS, type AvatarId } from '../../shared/agent-appearance'
import { botTemplateText, type BotTemplateView } from '../../shared/bot-templates'
import { NO_NEW_BOT_MODELS, type NewBotModels } from '../../shared/model-chains'
import { agentAppearanceStore } from './agentAppearance'
import { BotFormDialog } from './BotFormDialog'
import { ChoiceMenu } from './ChatControls'
import { useAssistant } from './context'
import { useT } from '../i18n'

type Props = {
  onClose(): void
  initialTemplate?: string
}

export function NewBotDialog({ onClose, initialTemplate }: Props) {
  const t = useT()
  const { store } = useAssistant()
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
    <BotFormDialog
      title={t('sidebar.newBot')}
      nameLabel={t('sidebar.newBot.name')}
      namePlaceholder={t('sidebar.newBot.namePlaceholder')}
      name={name}
      onNameChange={(next) => {
        nameTypedRef.current = next !== ''
        setName(next)
      }}
      avatarId={avatarId}
      onAvatarChange={setAvatarId}
      colorSlot={colorSlot}
      onColorChange={setColorSlot}
      busy={busy}
      canSubmit={canSubmit}
      submitLabel={busy ? t('sidebar.newBot.creating') : t('common.create')}
      onSubmit={submit}
      onClose={onClose}
    >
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
            {template ? botTemplateText(template).description : t('sidebar.newBot.blankNote')}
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
    </BotFormDialog>
  )
}
