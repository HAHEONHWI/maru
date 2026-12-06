import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { useSteadyAssistantState, useNow } from './context'
import { formatAge, formatBytes } from './format'
import { Icon } from './icons'
import { openAttachment } from './openAttachment'
import { selectTranscript } from './store'
import { IconButton } from './ui'

type LibraryFilter = 'all' | 'media' | 'files'

function isMedia(mimeType: string): boolean {
  return /^(image|video|audio)\//.test(mimeType)
}

export function ChatLibraryMenu({
  open: openProp,
  onOpenChange,
  trigger = true,
}: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: boolean
} = {}) {
  const t = useT()
  const state = useSteadyAssistantState()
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
            label={t('composer.library')}
            icon="file"
            iconSize={14}
            size="sm"
          />
        </Dialog.Trigger>
      ) : null}
      <Dialog.Portal>
        <Dialog.Overlay className="runs-dialog-overlay" />
        <Dialog.Content className="pane-library-dialog" aria-describedby={undefined}>
          <Dialog.Title className="pane-library-title">{t('composer.library')}</Dialog.Title>
          <div className="filter-chips" role="group" aria-label={t('composer.library.filter')}>
            {(
              [
                ['all', 'composer.library.all'],
                ['media', 'composer.library.media'],
                ['files', 'composer.library.files'],
              ] as const satisfies readonly (readonly [LibraryFilter, MessageKey])[]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="filter-chip"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {t(label)}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="rail-empty">{t('composer.library.empty')}</p>
          ) : (
            <ul className="library-list">
              {shown.map(({ key, attachment, timestamp }) => (
                <li key={key}>
                  <button
                    type="button"
                    className="library-row"
                    aria-label={t('composer.openFile', { name: attachment.name })}
                    onClick={() => {
                      setOpen(false)
                      void openAttachment(attachment, { artifacts: true })
                    }}
                  >
                    <span className="library-icon">
                      <Icon name={isMedia(attachment.mimeType) ? 'image' : 'file'} size={16} />
                    </span>
                    <span className="library-row-text">
                      <span className="library-row-title">{attachment.name}</span>
                      <span className="library-row-detail">
                        {formatBytes(attachment.size)} · {formatAge(timestamp, now)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="pane-library-actions">
            <Dialog.Close asChild>
              <button type="button" className="runs-button">
                {t('common.close')}
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
