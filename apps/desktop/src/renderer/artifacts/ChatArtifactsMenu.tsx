import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import type { ListedArtifact } from '../../shared/artifactList'
import { Icon } from '../assistant/icons'
import { IconButton } from '../assistant/ui'
import { loadArtifactList } from './listClient'
import { openListedArtifact } from './openArtifact'
import { useArtifactListSupport } from './useArtifactList'

/** Artifacts of the open conversation. Hidden until the server answers `artifact.list`. */
export function ChatArtifactsMenu({ sessionKey }: { sessionKey: string | null }) {
  const support = useArtifactListSupport()
  const [open, setOpen] = useState(false)
  const [artifacts, setArtifacts] = useState<ListedArtifact[] | null>(null)
  if (support !== 'yes' || !sessionKey) return null

  const show = (next: boolean) => {
    setOpen(next)
    if (!next) return
    setArtifacts(null)
    void loadArtifactList({ sessionKey }).then(setArtifacts)
  }

  return (
    <Dialog.Root open={open} onOpenChange={show}>
      <Dialog.Trigger asChild>
        <IconButton
          className="pane-header-button"
          label="Artifacts"
          icon="file"
          iconSize={14}
          size="sm"
        />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="pane-library-dialog" aria-describedby={undefined}>
          <Dialog.Title className="pane-library-title">Artifacts</Dialog.Title>
          {artifacts === null ? null : artifacts.length === 0 ? (
            <p className="rail-empty">No artifacts in this chat.</p>
          ) : (
            <ul className="library-list artifact-list">
              {artifacts.map((entry) => (
                <li key={`${entry.message}:${entry.media}:${entry.name}`}>
                  <button
                    type="button"
                    className="library-row"
                    onClick={() => {
                      openListedArtifact(entry, artifacts)
                      setOpen(false)
                    }}
                  >
                    <span className="library-icon">
                      <Icon name="file" size={16} />
                    </span>
                    <span className="library-row-text">
                      <span className="library-row-title">{entry.name}</span>
                      <span className="library-row-detail">{entry.time.slice(0, 10)}</span>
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
