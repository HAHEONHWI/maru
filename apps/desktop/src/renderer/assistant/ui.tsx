import * as Tooltip from '@radix-ui/react-tooltip'
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { PortalContainer, usePortalContainer } from './context'
import { Icon, type IconName } from './icons'

export function UiProvider({
  container,
  children,
}: {
  container: HTMLElement | null
  children: ReactNode
}) {
  return (
    <PortalContainer.Provider value={container}>
      <Tooltip.Provider delayDuration={500} skipDelayDuration={300}>
        {children}
      </Tooltip.Provider>
    </PortalContainer.Provider>
  )
}

type Side = 'top' | 'right' | 'bottom' | 'left'

export function Hint({
  label,
  side = 'bottom',
  children,
}: {
  label: string
  side?: Side
  children: ReactElement
}) {
  const container = usePortalContainer()
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Content className="tooltip" side={side} sideOffset={6} collisionPadding={8}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

type IconButtonProps = Omit<ComponentProps<'button'>, 'children'> & {
  label: string
  icon: IconName
  iconSize?: number
  size?: 'sm'
  hintSide?: Side
}

export function IconButton({
  label,
  icon,
  iconSize = 18,
  size,
  hintSide,
  className = 'icon-button',
  ...props
}: IconButtonProps) {
  return (
    <Hint label={label} side={hintSide}>
      <button type="button" className={className} data-size={size} aria-label={label} {...props}>
        <Icon name={icon} size={iconSize} />
      </button>
    </Hint>
  )
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h4 className="settings-group-title">{title}</h4>
      <div className="settings-card">{children}</div>
    </section>
  )
}

export function Row({
  label,
  description,
  children,
}: {
  label: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        <span className="settings-row-description">{description}</span>
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}
