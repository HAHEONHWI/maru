import * as Dialog from '@radix-ui/react-dialog'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { useAssistant, usePortalContainer } from './context'
import { useT } from '../i18n'

type Props = {
  agent: Agent
  onClose(): void
}

export function DeleteAgentDialog({ agent, onClose }: Props) {
  const t = useT()
  const { store } = useAssistant()
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const container = usePortalContainer()
  const name = appearance.displayName

  const confirm = () => {
    onClose()
    void store.deleteAgent(agent.id)
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">
              {t('sidebar.deleteConfirm', { name })}
            </Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              {t('sidebar.deleteBot.description', {
                name: '\u0000name\u0000',
                id: '\u0000id\u0000',
              })
                .split('\u0000')
                .map((part, index) =>
                  index % 2 === 0 ? (
                    part
                  ) : part === 'name' ? (
                    <strong key={index}>{name}</strong>
                  ) : (
                    <code key={index}>{agent.id}</code>
                  ),
                )}
            </Dialog.Description>
            <div className="memory-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={agent.isDefault}
                onClick={confirm}
              >
                {t('sidebar.deleteBot')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
