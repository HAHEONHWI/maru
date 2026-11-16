import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { usePortalContainer } from '../assistant/context'
import { copyLink, openLinkInAside, openLinkInBrowserPane } from './openLink'
import { useAsideLabel } from './useAsideLabel'

export type LinkMenuAnchor = { readonly x: number; readonly y: number }

type LinkMenuProps = {
  readonly url: string
  readonly open: boolean
  readonly anchor: LinkMenuAnchor | null
  readonly onOpenChange: (open: boolean) => void
  /** Override the Aside label (tests). */
  readonly asideLabel?: string
}

/** Context menu for http(s) links in chat and terminals (DESIGN.md Link menu). */
export function LinkMenu({ url, open, anchor, onOpenChange, asideLabel }: LinkMenuProps) {
  const container = usePortalContainer()
  const defaultAside = useAsideLabel()
  const aside = asideLabel ?? defaultAside

  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="link-menu-anchor"
          style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
          <DropdownMenu.Item className="menu-item" onSelect={() => openLinkInBrowserPane(url)}>
            Open in browser pane
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => openLinkInAside(url)}>
            {aside}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() => {
              void copyLink(url)
            }}
          >
            Copy link
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
