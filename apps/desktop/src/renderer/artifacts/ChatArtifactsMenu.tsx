import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import type { ListedArtifact } from '../../shared/artifactList'
import { Icon } from '../assistant/icons'
import { IconButton } from '../assistant/ui'
import { documentTabTitle, listDocuments } from './catalog'
import { artifactChoices, type ArtifactChoice } from './combinedList'
import { openDocumentTab } from './commands'
import { loadArtifactPage } from './listClient'
import { openListedArtifact } from './openArtifact'
import { useArtifactListSupport } from './useArtifactList'

type MenuList = {
  readonly choices: readonly ArtifactChoice[]
  readonly files: readonly ListedArtifact[]
}

/** Artifacts of the open conversation. Hidden until the server answers `artifact.list`. */
export function ChatArtifactsMenu({
  sessionKey,
  open: openProp,
  onOpenChange,
  trigger = true,
}: {
  sessionKey: string | null
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** False when a parent menu opens the dialog, so this stays mounted after that menu closes. */
  trigger?: boolean
}) {
  const support = useArtifactListSupport()
  const [uncontrolled, setUncontrolled] = useState(false)
  const [loaded, setLoaded] = useState<{ key: string; list: MenuList } | null>(null)
  const open = openProp ?? uncontrolled
  const requestKey = open && support === 'yes' && sessionKey ? sessionKey : ''

  useEffect(() => {
    if (!requestKey) return
    let live = true
    void loadArtifactPage({ sessionKey: requestKey }).then((page) => {
      if (!live) return
      const conversationId = page.conversationId ?? onlyConversation(page.artifacts)
      setLoaded({
        key: requestKey,
        list: {
          files: page.artifacts,
          choices: artifactChoices({
            files: page.artifacts,
            documents: listDocuments(),
            scope: { conversationId },
            titleOf: (document) => documentTabTitle(document.id),
          }),
        },
      })
    })
    return () => {
      live = false
    }
  }, [requestKey])

  const list = loaded?.key === requestKey ? loaded.list : null

  if (support !== 'yes' || !sessionKey) return null

  const show = (next: boolean) => {
    if (openProp === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }

  return (
    <Dialog.Root open={open} onOpenChange={show}>
      {trigger ? (
        <Dialog.Trigger asChild>
          <IconButton
            className="pane-header-button"
            label="Artifacts"
            icon="file"
            iconSize={14}
            size="sm"
          />
        </Dialog.Trigger>
      ) : null}
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="pane-library-dialog" aria-describedby={undefined}>
          <Dialog.Title className="pane-library-title">Artifacts</Dialog.Title>
          {list === null ? null : list.choices.length === 0 ? (
            <p className="rail-empty">No artifacts in this chat.</p>
          ) : (
            <ul className="library-list artifact-list">
              {list.choices.map((choice) => (
                <li key={choice.id}>
                  <button
                    type="button"
                    className="library-row"
                    onClick={() => {
                      openChoice(choice, list.files)
                      show(false)
                    }}
                  >
                    <span className="library-icon">
                      <Icon name={choice.kind === 'document' ? 'fileText' : 'file'} size={16} />
                    </span>
                    <span className="library-row-text">
                      <span className="library-row-title">{choice.title}</span>
                      <span className="library-row-detail">{choice.detail}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function onlyConversation(files: readonly ListedArtifact[]): string | null {
  const ids = new Set(files.map((entry) => entry.conversation))
  if (ids.size !== 1) return null
  return [...ids][0] ?? null
}

function openChoice(choice: ArtifactChoice, files: readonly ListedArtifact[]): void {
  if (choice.kind === 'file') openListedArtifact(choice.entry, files)
  else openDocumentTab(choice.documentId)
}
