import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Fragment, useState } from 'react'
import { foldModelMenu, toggleGroup } from '../../shared/model-fold'
import {
  DEFAULT_CHOICE,
  modelName,
  thinkingLabel,
  thinkingLevelsFor,
  type Availability,
  type ModelOption,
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
import './model-menu.css'

const SCROLL_AFTER = 7

type Item = {
  id: string
  label: string
  detail?: string
  disabledReason?: string | null
  group?: string
  tooltip?: string
  badge?: string
  older?: { group: string; open: boolean }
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
  onToggleOlder,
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
  onToggleOlder?(group: string): void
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
                {item.older ? (
                  <DropdownMenu.Item
                    className="menu-item model-older"
                    aria-expanded={item.older.open}
                    onSelect={(event) => {
                      event.preventDefault()
                      onToggleOlder?.(item.older?.group ?? '')
                    }}
                  >
                    <Icon name={item.older.open ? 'chevronDown' : 'chevronRight'} size={14} />
                    <span className="menu-item-title">Older models</span>
                  </DropdownMenu.Item>
                ) : (
                  <DropdownMenu.RadioItem
                    value={item.id}
                    className="menu-item choice-item"
                    disabled={Boolean(item.disabledReason)}
                    {...(item.group
                      ? {
                          'aria-label': item.badge
                            ? `${item.label}, ${item.badge}, ${item.group}`
                            : `${item.label}, ${item.group}`,
                        }
                      : item.badge
                        ? { 'aria-label': `${item.label}, ${item.badge}` }
                        : {})}
                  >
                    <span className="choice-text">
                      <span className="model-choice-line">
                        <span
                          className="menu-item-title"
                          {...(item.tooltip ? { title: item.tooltip } : {})}
                        >
                          {item.label}
                        </span>
                        {item.badge && <span className="model-new-badge">{item.badge}</span>}
                      </span>
                      {(item.disabledReason ?? item.detail) && (
                        <span className="choice-detail">{item.disabledReason ?? item.detail}</span>
                      )}
                    </span>
                    <DropdownMenu.ItemIndicator className="choice-check">
                      <Icon name="check" size={14} />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                )}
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

function modelIdOf(ref: string): string {
  const slash = ref.indexOf('/')
  return slash >= 0 ? ref.slice(slash + 1) : ref
}

function foldedModelItems(
  models: readonly ModelOption[],
  selected: string | null,
  openGroups: ReadonlySet<string>,
): Item[] {
  const rows = foldModelMenu(
    models.map((option) => ({ ...option, id: option.ref })),
    new Set(selected ? [selected] : []),
    openGroups,
  )
  return rows.map((row) => {
    if (row.kind === 'older') {
      return {
        id: `older:${row.group}`,
        label: 'Older models',
        ...(row.group ? { group: row.group } : {}),
        older: { group: row.group, open: row.open },
      }
    }
    const option = row.model
    return {
      id: option.ref,
      label: option.group ? (option.short ?? option.name) : option.name,
      disabledReason: option.unavailable,
      tooltip: modelIdOf(option.ref),
      ...(option.isNew ? { badge: 'New' } : {}),
      ...(option.group ? { group: option.group } : {}),
    }
  })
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
  const [olderOpen, setOlderOpen] = useState<ReadonlySet<string>>(() => new Set())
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
          ...foldedModelItems(view?.models ?? [], effectiveModel, olderOpen),
        ]}
        value={settings.model ?? DEFAULT_CHOICE}
        align="end"
        onSelect={(id) => select({ model: id || null })}
        onToggleOlder={(group) => setOlderOpen((open) => toggleGroup(open, group))}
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
