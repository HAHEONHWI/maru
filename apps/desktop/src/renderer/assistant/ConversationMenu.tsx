import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import { ChatArtifactsMenu } from '../artifacts/ChatArtifactsMenu'
import { useArtifactListSupport } from '../artifacts/useArtifactList'
import { ChatLibraryMenu } from './ChatLibraryMenu'
import { useAssistant, useSteadyAssistantState, usePortalContainer } from './context'
import { conversationMarkdown, exportConversationFile } from './conversationExport'
import { selectTranscript } from './store'
import { IconButton } from './ui'
import { useT } from '../i18n'

export function ConversationMenu() {
  const t = useT()
  const { store } = useAssistant()
  const state = useSteadyAssistantState()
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
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <IconButton label={t('chat.menu.label')} icon="more" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal container={container}>
          <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
            <DropdownMenu.Item className="menu-item" onSelect={onExport}>
              {t('chat.menu.export')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={() => setLibrary(true)}>
              {t('chat.menu.library')}
            </DropdownMenu.Item>
            {support === 'yes' && sessionKey ? (
              <DropdownMenu.Item className="menu-item" onSelect={() => setArtifacts(true)}>
                {t('chat.menu.artifacts')}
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
