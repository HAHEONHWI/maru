import * as Dialog from '@radix-ui/react-dialog'
import { formatList, useT } from '../i18n'
import {
  connectionAddress,
  type ServerConnection,
  type ServerConnector,
} from '../../shared/server-connectors'
import { usePortalContainer } from './context'
import { Icon } from './icons'

export type Confirm =
  | { kind: 'remove'; connector: ServerConnector; siblings: readonly ServerConnector[] }
  | { kind: 'sign-out'; connection: ServerConnection }

export function ConfirmDialog({
  confirm,
  onCancel,
  onConfirm,
}: {
  confirm: Confirm | null
  onCancel(): void
  onConfirm(confirm: Confirm): void
}) {
  const t = useT()
  const container = usePortalContainer()
  let title = ''
  let description = ''
  let action = ''
  if (confirm?.kind === 'remove') {
    const others = confirm.siblings.filter((item) => item.id !== confirm.connector.id)
    title = t('connectors.confirm.removeTitle', { name: confirm.connector.title })
    action = t('common.remove')
    description =
      confirm.connector.plugin === null
        ? t('connectors.confirm.removeCustom')
        : others.length > 0
          ? t('connectors.confirm.removePluginWith', {
              plugin: confirm.connector.plugin,
              others: formatList(others.map((item) => item.title)),
            })
          : t('connectors.confirm.removePlugin', { plugin: confirm.connector.plugin })
  } else if (confirm?.kind === 'sign-out') {
    title = t('connectors.confirm.signOutTitle', {
      address: connectionAddress(confirm.connection),
    })
    action = t('connectors.signOut')
    description = confirm.connection.isDefault
      ? t('connectors.confirm.signOutDefault')
      : t('connectors.confirm.signOutOther')
  }
  return (
    <Dialog.Root open={confirm !== null} onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">
              <Icon name="alert" size={16} />
              {title}
            </Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              {description}
            </Dialog.Description>
            <div className="confirm-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                onClick={() => confirm && onConfirm(confirm)}
              >
                {action}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
