import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import { ChatArtifactsMenu } from '../artifacts/ChatArtifactsMenu'
import { useArtifactListSupport } from '../artifacts/useArtifactList'
import { ChatLibraryMenu } from './ChatLibraryMenu'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import { conversationMarkdown, exportConversationFile } from './conversationExport'
import { selectTranscript } from './store'
import { IconButton } from './ui'

/** Export, Library, and Artifacts. They used to live on the chat pane header. */
export function ConversationMenu() {
  const { store } = useAssistant()
  const state = useAssistantState()
  const container = usePortalContainer()
  const support = useArtifactListSupport()
  const sessionKey = state.view?.session?.kind === 'existing' ? state.view.session.key : null
  const [library, setLibrary] = useState(false)
  const [artifacts, setArtifacts] = useState(false)

  function onExport(): void {
    const transcript = selectTranscript(store.getState())
    const messages = transcript?.status === 'ready' ? transcript.messages : []
    void exportConversationFile('conversation', conversationMarkdown(messages))
  }

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <IconButton label="Conversation menu" icon="more" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
            <DropdownMenu.Item className="menu-item" onSelect={onExport}>
              Export
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={() => setLibrary(true)}>
              Library
            </DropdownMenu.Item>
            {support === 'yes' && sessionKey ? (
              <DropdownMenu.Item className="menu-item" onSelect={() => setArtifacts(true)}>
                Artifacts
              </DropdownMenu.Item>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ChatLibraryMenu open={library} onOpenChange={setLibrary} trigger={false} />
      <ChatArtifactsMenu
        sessionKey={sessionKey}
        open={artifacts}
        onOpenChange={setArtifacts}
        trigger={false}
      />
    </>
  )
}
