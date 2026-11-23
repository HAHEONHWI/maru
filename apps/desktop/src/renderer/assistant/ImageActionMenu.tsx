import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { PreviewImage } from './attachmentModel'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import { openImageTarget, previewOpenTarget, revealLocalImage, saveImageAs } from './imageActions'
import { useImageCopy } from './useImageCopy'

export type MenuAnchor = { x: number; y: number }

export function ImageActionMenu({
  image,
  open,
  onOpenChange,
  anchor,
  onOpenInPane,
}: {
  image: PreviewImage
  open: boolean
  onOpenChange(open: boolean): void
  anchor: MenuAnchor | null
  onOpenInPane?: (() => void) | null
}) {
  const container = usePortalContainer()
  const openTarget = previewOpenTarget(image)
  const canReveal = Boolean(image.localPath)
  const { copied, copy, reset } = useImageCopy()

  return (
    <DropdownMenu.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) reset()
      }}
    >
      <DropdownMenu.Trigger asChild>
        <span
          aria-hidden="true"
          className="attachment-thumb-menu-anchor"
          style={anchor ? { left: anchor.x, top: anchor.y } : undefined}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="start" sideOffset={4}>
          <DropdownMenu.Item className="menu-item" onSelect={() => copy(image)}>
            <Icon name={copied ? 'check' : 'copy'} />
            <span className="menu-item-title">{copied ? 'Copied' : 'Copy image'}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => saveImageAs(image)}>
            <Icon name="download" />
            <span className="menu-item-title">Save image as…</span>
          </DropdownMenu.Item>
          {onOpenInPane && (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                onOpenChange(false)
                onOpenInPane()
              }}
            >
              <Icon name="globe" />
              <span className="menu-item-title">Open drawing</span>
            </DropdownMenu.Item>
          )}
          {openTarget && (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                void openImageTarget(openTarget)
              }}
            >
              <Icon name={openTarget.kind === 'http' ? 'globe' : 'file'} />
              <span className="menu-item-title">Open in default app</span>
            </DropdownMenu.Item>
          )}
          {canReveal && (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                void revealLocalImage(image.localPath)
              }}
            >
              <Icon name="folder" />
              <span className="menu-item-title">Reveal file</span>
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
