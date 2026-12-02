import * as Dialog from '@radix-ui/react-dialog'
import { SOUL_HEADINGS, type SoulEvent } from '@chaeyn/maru-protocol'
import { useState } from 'react'
import { useT } from '../i18n'
import { usePortalContainer } from './context'
import { changeSoul, useSoul } from './soulClient'
import { IconButton } from './ui'

const LINE = {
  applied: 'chat.soul.updated',
  pending: 'chat.soul.pending',
  rejected: 'chat.soul.rejected',
  reverted: 'chat.soul.reverted',
} as const

export function SoulChangeRow({ event }: { event: SoulEvent }) {
  const t = useT()
  const [viewing, setViewing] = useState(false)
  const [done, setDone] = useState(false)
  const section = SOUL_HEADINGS[event.section]
  const line = t(LINE[event.status], { section })
  const canRevert = event.status === 'applied' && !done
  const revert = async () => {
    const ok = await changeSoul(event.bot, event.change, 'revert', (error) =>
      t('sidebar.info.soulCouldnt', { error }),
    )
    if (ok) setDone(true)
  }
  return (
    <p className="system-line system-line-soul">
      <span>{line}</span>
      <button type="button" className="link-button" onClick={() => setViewing(true)}>
        {t('chat.soul.view')}
      </button>
      {canRevert && (
        <button type="button" className="link-button" onClick={() => void revert()}>
          {t('chat.soul.revert')}
        </button>
      )}
      {viewing && <SoulDiff event={event} onClose={() => setViewing(false)} />}
    </p>
  )
}

function SoulDiff({ event, onClose }: { event: SoulEvent; onClose(): void }) {
  const t = useT()
  const container = usePortalContainer()
  const { loaded } = useSoul(event.bot)
  const change =
    loaded.state === 'ready'
      ? loaded.view.changes.find((row) => row.id === event.change)
      : undefined
  const section = SOUL_HEADINGS[event.section]
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="modal soul-diff" aria-describedby={undefined}>
            <header className="modal-header">
              <Dialog.Title className="modal-title">
                {t('chat.soul.title', { section })}
              </Dialog.Title>
              <Dialog.Close asChild>
                <IconButton label={t('common.close')} icon="close" iconSize={16} />
              </Dialog.Close>
            </header>
            {change ? (
              <div className="soul-diff-body">
                <h4>{t('chat.soul.before')}</h4>
                <p className="soul-diff-text" data-side="before">
                  {change.before || t('sidebar.info.soulEmpty')}
                </p>
                <h4>{t('chat.soul.after')}</h4>
                <p className="soul-diff-text" data-side="after">
                  {change.after || t('sidebar.info.soulEmpty')}
                </p>
              </div>
            ) : (
              <p className="bot-info-note">
                {loaded.state === 'failed' ? loaded.result.error : t('sidebar.info.soulLoading')}
              </p>
            )}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
