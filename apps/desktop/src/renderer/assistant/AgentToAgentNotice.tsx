import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import type { AgentToAgentPolicy } from '../../shared/groups'
import { useAssistant, usePortalContainer } from './context'

type Props = {
  policy: AgentToAgentPolicy | null
  error: string | null
  onClose(): void
  /** Called after the user confirms enabling on the Gateway (when allowed). */
  onEnabled?(): void
}

/**
 * Shown when Gateway `tools.agentToAgent` is disabled (or unreadable).
 * Never patches config until the user confirms Enable.
 */
export function AgentToAgentNotice({ policy, error, onClose, onEnabled }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const canEnable = !!policy?.canPatch

  const enable = async () => {
    if (busy || !canEnable) return
    setBusy(true)
    setActionError(null)
    const result = await store.enableAgentToAgent()
    setBusy(false)
    if (!result.ok) {
      setActionError(result.error)
      return
    }
    onEnabled?.()
    onClose()
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="memory-dialog" role="alertdialog" aria-describedby={undefined}>
            <Dialog.Title className="memory-dialog-title">
              Agent-to-agent messaging is off
            </Dialog.Title>
            <Dialog.Description className="memory-dialog-description">
              Bot-to-bot messages and group coordination need Gateway{' '}
              <code>tools.agentToAgent.enabled</code> (default on). Turn it on in the Gateway
              config, or confirm below so Maru can set it with <code>config.patch</code>.
            </Dialog.Description>
            {(error || actionError) && (
              <p className="memory-dialog-description" data-tone="danger" role="alert">
                {actionError ?? error}
              </p>
            )}
            <div className="memory-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button" disabled={busy}>
                  Close
                </button>
              </Dialog.Close>
              {canEnable && (
                <button
                  type="button"
                  className="text-button"
                  data-variant="danger"
                  disabled={busy}
                  onClick={() => void enable()}
                >
                  {busy ? 'Enabling…' : 'Enable agent-to-agent'}
                </button>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
