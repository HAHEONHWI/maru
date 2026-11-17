import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import type { Agent } from '../../shared/assistant'
import { agentAppearanceStore, useResolvedAppearance } from './agentAppearance'
import { useAssistant, usePortalContainer } from './context'
import { clearHiddenAgent } from './hiddenAgents'
import { clearPinnedAgent } from './pinnedAgents'

type Props = {
  agent: Agent
  onClose(): void
}

export function DeleteAgentDialog({ agent, onClose }: Props) {
  const { store } = useAssistant()
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const container = usePortalContainer()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = appearance.displayName

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await store.deleteAgent(agent.id)
    if (!result.ok) {
      setBusy(false)
      setError(result.error)
      return
    }
    clearPinnedAgent(agent.id)
    clearHiddenAgent(agent.id)
    await agentAppearanceStore.set(agent.id, null)
    onClose()
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">Delete {name}?</Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              This removes the Gateway agent <strong>{name}</strong> (<code>{agent.id}</code>).
              Local appearance and pin state for this bot are cleared. The default bot cannot be
              deleted.
            </Dialog.Description>
            {error && (
              <p className="memory-dialog-description" data-tone="danger" role="alert">
                {error}
              </p>
            )}
            <div className="memory-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button" disabled={busy}>
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={busy || agent.isDefault}
                onClick={() => void confirm()}
              >
                {busy ? 'Deleting…' : 'Delete bot'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
