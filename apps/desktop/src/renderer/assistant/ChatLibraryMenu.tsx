import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import { useAssistantState, useNow } from './context'
import { formatAge, formatBytes } from './format'
import { Icon } from './icons'
import { selectTranscript } from './store'
import { IconButton } from './ui'

type LibraryFilter = 'all' | 'media' | 'files'

function isMedia(mimeType: string): boolean {
  return /^(image|video|audio)\//.test(mimeType)
}

/** Files shared in this chat. The conversation menu opens it without a header button. */
export function ChatLibraryMenu({
  open: openProp,
  onOpenChange,
  trigger = true,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: boolean
} = {}) {
  const state = useAssistantState()
  const [uncontrolled, setUncontrolled] = useState(false)
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const open = openProp ?? uncontrolled
  const now = useNow(open, 60_000)
  const transcript = selectTranscript(state)
  const attachments = (transcript?.status === 'ready' ? transcript.messages : []).flatMap(
    (message) =>
      message.attachments.map((attachment, index) => ({
        key: `${message.id}-${index}`,
        attachment,
        timestamp: message.timestamp,
      })),
  )
  const shown = attachments.filter(
    ({ attachment }) => filter === 'all' || (filter === 'media') === isMedia(attachment.mimeType),
  )

  const setOpen = (next: boolean) => {
    if (openProp === undefined) setUncontrolled(next)
    onOpenChange?.(next)
  }

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      {trigger ? (
        <Dialog.Trigger asChild>
          <IconButton
            className="pane-header-button"
            label="Library"
            icon="file"
            iconSize={14}
            size="sm"
          />
        </Dialog.Trigger>
      ) : null}
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="pane-library-dialog" aria-describedby={undefined}>
          <Dialog.Title className="pane-library-title">Library</Dialog.Title>
          <div className="filter-chips" role="group" aria-label="Filter files">
            {(
              [
                ['all', 'All'],
                ['media', 'Media'],
                ['files', 'Files'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="filter-chip"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="rail-empty">Files shared in this chat show up here.</p>
          ) : (
            <ul className="library-list">
              {shown.map(({ key, attachment, timestamp }) => (
                <li key={key} className="library-row">
                  <span className="library-icon">
                    <Icon name={isMedia(attachment.mimeType) ? 'image' : 'file'} size={16} />
                  </span>
                  <span className="library-row-text">
                    <span className="library-row-title">{attachment.name}</span>
                    <span className="library-row-detail">
                      {formatBytes(attachment.size)} · {formatAge(timestamp, now)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="pane-library-actions">
            <Dialog.Close asChild>
              <button type="button" className="runs-button">
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
