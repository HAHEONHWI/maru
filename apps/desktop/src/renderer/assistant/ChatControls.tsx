import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Fragment } from 'react'
import {
  DEFAULT_CHOICE,
  modelName,
  thinkingLabel,
  thinkingLevelsFor,
  type Availability,
} from '../../shared/session-settings'
import { usePortalContainer } from './context'
import { Icon, type IconName } from './icons'
import { Hint } from './ui'
import {
  modelListStatus,
  type ChatControlsModel,
  type Loaded,
  type MenuStatus,
} from './useChatControls'

const SCROLL_AFTER = 7

type Item = {
  id: string
  label: string
  detail?: string
  disabledReason?: string | null
  group?: string
}

export function ChoiceMenu({
  name,
  icon,
  text,
  tone,
  availability,
  items,
  value,
  align,
  side = 'top',
  status,
  open,
  onOpen,
  onOpenChange,
  onSelect,
}: {
  name: string
  icon?: IconName
  text: string
  tone?: 'warning'
  availability: Availability
  items: Item[]
  value: string
  align: 'start' | 'end'
  side?: 'top' | 'bottom'
  status?: MenuStatus | null
  open?: boolean
  onOpen?: () => void
  onOpenChange?: (open: boolean) => void
  onSelect(id: string): void
}) {
  const container = usePortalContainer()
  const label = `${name}: ${text}`
  const rows =
    items.length +
    items.filter((item, index) => item.group && item.group !== items[index - 1]?.group).length
  const content = (
    <>
      {icon && <Icon name={icon} size={14} />}
      <span className="control-chip-text">{text}</span>
      <Icon name="chevronDown" size={12} />
    </>
  )
  if (!availability.ok) {
    return (
      <Hint label={availability.reason} side={side}>
        <button
          type="button"
          className="control-chip"
          data-tone={tone}
          aria-label={`${label}. ${availability.reason}`}
          aria-disabled="true"
        >
          {content}
        </button>
      </Hint>
    )
  }
  return (
    <DropdownMenu.Root
      {...(open === undefined ? {} : { open })}
      onOpenChange={(next) => {
        if (next) onOpen?.()
        onOpenChange?.(next)
      }}
    >
      <DropdownMenu.Trigger className="control-chip" data-tone={tone} aria-label={label}>
        {content}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          className={rows > SCROLL_AFTER ? 'menu menu-scroll' : 'menu'}
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={name}
        >
          <DropdownMenu.RadioGroup value={value} onValueChange={onSelect}>
            {items.map((item, index) => (
              <Fragment key={item.id}>
                {item.group && item.group !== items[index - 1]?.group && (
                  <DropdownMenu.Label className="menu-group-label">{item.group}</DropdownMenu.Label>
                )}
                <DropdownMenu.RadioItem
                  value={item.id}
                  className="menu-item choice-item"
                  disabled={Boolean(item.disabledReason)}
                  {...(item.group ? { 'aria-label': `${item.label}, ${item.group}` } : {})}
                >
                  <span className="choice-text">
                    <span className="menu-item-title">{item.label}</span>
                    {(item.disabledReason ?? item.detail) && (
                      <span className="choice-detail">{item.disabledReason ?? item.detail}</span>
                    )}
                  </span>
                  <DropdownMenu.ItemIndicator className="choice-check">
                    <Icon name="check" size={14} />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              </Fragment>
            ))}
          </DropdownMenu.RadioGroup>
          {status && (
            <>
              <DropdownMenu.Separator className="menu-separator" />
              <DropdownMenu.Label className="menu-status" data-tone={status.tone} role="status">
                {status.text}
              </DropdownMenu.Label>
              {status.onRetry && (
                <DropdownMenu.Item className="menu-item" onSelect={status.onRetry}>
                  <Icon name="retry" size={14} />
                  <span className="menu-item-title">Retry</span>
                </DropdownMenu.Item>
              )}
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const LOADING: Availability = { ok: false, reason: 'Loading chat settings…' }

function gateFor(loaded: Loaded, saving = 'Saving…') {
  return (availability: Availability): Availability => {
    if (loaded.status === 'failed') return { ok: false, reason: loaded.error }
    if (!availability.ok) return availability
    if (loaded.status !== 'ready') return LOADING
    return loaded.saving ? { ok: false, reason: saving } : availability
  }
}

export function ModelControls({
  model,
  menuOpen,
  onMenuOpenChange,
}: {
  model: ChatControlsModel
  menuOpen?: boolean
  onMenuOpenChange?: (open: boolean) => void
}) {
  const { loaded, access, settings, select, reload, revalidate } = model
  const gate = gateFor(loaded)
  const gateModel = gateFor(loaded, 'Switching model…')
  const view = loaded.status === 'ready' ? loaded.view : null
  const defaults = view?.defaults
  const effectiveModel = settings.model ?? defaults?.model ?? null
  const levels = view ? thinkingLevelsFor(view, effectiveModel) : []
  const effort = settings.thinkingLevel ?? defaults?.thinkingLevel ?? null
  const status = modelListStatus(loaded, () => reload(true))
  const modelAvailability =
    status?.tone === 'error' && access.model.ok ? access.model : gateModel(access.model)
  return (
    <>
      <ChoiceMenu
        name="Model"
        text={view ? modelName(view, effectiveModel) : 'Model'}
        tone={status?.tone === 'error' ? 'warning' : undefined}
        availability={modelAvailability}
        status={status}
        {...(menuOpen === undefined ? {} : { open: menuOpen })}
        onOpen={revalidate}
        {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}
        items={[
          {
            id: DEFAULT_CHOICE,
            label: 'Default',
            detail: view ? modelName(view, defaults?.model ?? null) : undefined,
          },
          ...(view?.models ?? []).map((option) => ({
            id: option.ref,
            label: option.group ? (option.short ?? option.name) : option.name,
            disabledReason: option.unavailable,
            ...(option.group ? { group: option.group } : {}),
          })),
        ]}
        value={settings.model ?? DEFAULT_CHOICE}
        align="end"
        onSelect={(id) => select({ model: id || null })}
      />
      <ChoiceMenu
        name="Reasoning effort"
        text={effort ? thinkingLabel(effort) : 'Effort'}
        availability={gate(access.thinking)}
        items={[
          {
            id: DEFAULT_CHOICE,
            label: 'Default',
            detail: defaults?.thinkingLevel ? thinkingLabel(defaults.thinkingLevel) : undefined,
          },
          ...levels.map((level) => ({ id: level.id, label: thinkingLabel(level.id) })),
        ]}
        value={settings.thinkingLevel ?? DEFAULT_CHOICE}
        align="end"
        onSelect={(id) => select({ thinkingLevel: id || null })}
      />
    </>
  )
}
