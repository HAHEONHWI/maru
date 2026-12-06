import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconButton } from '../../assistant/ui'
import type { PageExportMode } from './pageExport'
import { useT } from '../../i18n'

function exportPage(documentId: string, mode: PageExportMode): void {
  void import('./pageExport').then((mod) => mod.exportOpenPage(documentId, mode))
}

export function DocumentPageMenu({ documentId }: { documentId: string }) {
  const t = useT()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton
          className="pane-header-button"
          label={t('artifacts.pageMenu.label')}
          icon="more"
          iconSize={14}
          size="sm"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          <DropdownMenu.Item className="menu-item" onSelect={() => exportPage(documentId, 'save')}>
            {t('artifacts.pageMenu.save')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => exportPage(documentId, 'copy')}>
            {t('artifacts.pageMenu.copy')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
