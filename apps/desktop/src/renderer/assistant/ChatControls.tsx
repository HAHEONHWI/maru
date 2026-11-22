import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Fragment, useState } from 'react'
import {
  DEFAULT_CHOICE,
  isPermissionMode,
  modelName,
  PERMISSION_COPY,
  permissionItems,
  thinkingLabel,
  thinkingLevelsFor,
  type Availability,
  type PermissionMode,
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

/** Short menus show every item, so a disabled item's reason is never scrolled away. */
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

export function FullAccessDialog({
  open,
  subject,
  host = 'the Gateway host',
  onCancel,
  onConfirm,
}: {
  open: boolean
  /** Who gets full access, such as an agent's name or "new chats". */
  subject: string
  host?: string
  onCancel(): void
  onConfirm(): void
}) {
  const container = usePortalContainer()
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">
              <Icon name="alert" size={16} />
              Turn on full access for {subject}?
            </Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              The agent can then read and change any file and run any command on {host} without
              asking you. Pending approvals are canceled, and switching back does not undo what it
              already did.
            </Dialog.Description>
            <div className="confirm-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                onClick={onConfirm}
              >
                Allow full access
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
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

/**
 * The permission picker. The composer and Settings → New chats both use it, so
 * full access always asks for confirmation before `onChange` sees it.
 */
export function PermissionMenu({
  name,
  value,
  agentDefault,
  availability,
  fullAccess,
  subject,
  host,
  align,
  side,
  onChange,
}: {
  name: string
  value: PermissionMode | null
  agentDefault: PermissionMode | null
  availability: Availability
  fullAccess: Availability
  /** Who gets full access in the confirmation, such as an agent's name or "new chats". */
  subject: string
  host?: string
  align: 'start' | 'end'
  side?: 'top' | 'bottom'
  onChange(permissionMode: PermissionMode | null): void
}) {
  const [confirming, setConfirming] = useState(false)
  const effective = value ?? agentDefault
  let text = 'Default permissions'
  if (value) text = PERMISSION_COPY[value].label
  else if (agentDefault) text = `Default (${PERMISSION_COPY[agentDefault].label})`
  return (
    <>
      <ChoiceMenu
        name={name}
        icon="shield"
        text={text}
        tone={effective === 'full' ? 'warning' : undefined}
        availability={availability}
        items={permissionItems(agentDefault, fullAccess, host)}
        value={value ?? DEFAULT_CHOICE}
        align={align}
        side={side}
        onSelect={(id) => {
          if (id === 'full') setConfirming(true)
          else onChange(isPermissionMode(id) ? id : null)
        }}
      />
      <FullAccessDialog
        open={confirming}
        subject={subject}
        {...(host ? { host } : {})}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          onChange('full')
        }}
      />
    </>
  )
}

/** Left of the composer's bottom row. Full access asks for confirmation first. */
export function PermissionControl({
  model,
  agentName,
}: {
  model: ChatControlsModel
  agentName: string
}) {
  const { loaded, access, host, settings, select } = model
  return (
    <PermissionMenu
      name="Permissions"
      value={settings.permissionMode}
      agentDefault={loaded.status === 'ready' ? loaded.view.defaults.permissionMode : null}
      availability={gateFor(loaded)(access.permission)}
      fullAccess={access.fullAccess}
      subject={agentName}
      {...(host === 'Maru Server' ? { host } : {})}
      align="start"
      onChange={(permissionMode) => select({ permissionMode })}
    />
  )
}

/** Right of the composer's bottom row: the model, then its reasoning effort. */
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
  // A list that failed to load still opens, so the error and Retry are one click away.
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
