import * as Tooltip from '@radix-ui/react-tooltip'
import { Button as GlisseButton } from 'glisse'
import type { ComponentProps, CSSProperties, ReactElement, ReactNode } from 'react'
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
  railExtension,
  content,
  children,
}: {
  label: string
  content?: ReactNode
  side?: Side
  railExtension?: { selectedColor?: string }
  children: ReactElement
}) {
  const container = usePortalContainer()
  const selectedColor = railExtension?.selectedColor
  return (
    <Tooltip.Root
      delayDuration={railExtension ? 0 : undefined}
      disableHoverableContent={railExtension ? true : undefined}
    >
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Content
          className="tooltip"
          data-rail-extension={railExtension ? '' : undefined}
          data-selected={selectedColor ? true : undefined}
          style={
            selectedColor ? ({ '--rail-bot-color': selectedColor } as CSSProperties) : undefined
          }
          side={side}
          sideOffset={railExtension ? -1 : 6}
          collisionPadding={8}
        >
          {railExtension ? (
            <span className="bot-rail-hint-label">{label}</span>
          ) : (
            (content ?? label)
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

type GlassButtonProps = ComponentProps<'button'> & { icon?: ReactNode }

export function GlassButton({
  icon,
  className,
  children,
  type = 'button',
  ...props
}: GlassButtonProps) {
  if (typeof ResizeObserver !== 'function' || typeof globalThis.matchMedia !== 'function') {
    return (
      <button
        {...props}
        type={type}
        className={className ? `lg-glass lg-button ${className}` : 'lg-glass lg-button'}
        data-icon={icon == null ? undefined : children == null ? 'only' : ''}
      >
        {icon}
        {children}
      </button>
    )
  }
  return (
    <GlisseButton {...props} type={type} className={className} icon={icon}>
      {children}
    </GlisseButton>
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
