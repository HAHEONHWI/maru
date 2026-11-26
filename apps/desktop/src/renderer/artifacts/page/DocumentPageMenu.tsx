import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconButton } from '../../assistant/ui'
import { exportOpenPage } from './pageExport'

/** Save as Markdown… and Copy as Markdown. The document stays on the server. */
export function DocumentPageMenu({ documentId }: { documentId: string }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          className="pane-header-button"
          label="Document menu"
          icon="more"
          iconSize={14}
          size="sm"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() => void exportOpenPage(documentId, 'save')}
          >
            Save as Markdown…
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() => void exportOpenPage(documentId, 'copy')}
          >
            Copy as Markdown
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
