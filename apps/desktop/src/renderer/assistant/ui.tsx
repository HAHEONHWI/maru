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
