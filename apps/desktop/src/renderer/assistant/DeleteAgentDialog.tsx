import * as Dialog from '@radix-ui/react-dialog'
import type { Agent } from '../../shared/assistant'
import { useResolvedAppearance } from './agentAppearance'
import { useAssistant, usePortalContainer } from './context'

type Props = {
  agent: Agent
  onClose(): void
}

export function DeleteAgentDialog({ agent, onClose }: Props) {
  const { store } = useAssistant()
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const container = usePortalContainer()
  const name = appearance.displayName

  const confirm = () => {
    // Close immediately; the store applies the roster update and rolls back on failure.
    onClose()
    void store.deleteAgent(agent.id)
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">Delete {name}?</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              This removes the Gateway agent <strong>{name}</strong> (<code>{agent.id}</code>).
              Local appearance and pin state for this bot are cleared. The default bot cannot be
              deleted.
            </Dialog.Description>
            <div className="memory-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={agent.isDefault}
                onClick={confirm}
              >
                Delete bot
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
