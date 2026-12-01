import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useId, useState, type FormEvent } from 'react'
import type { FeatureMissing } from '@chaeyn/maru-protocol'
import type { VaultStatus } from '../../shared/vault'
import { usePortalContainer } from '../assistant/context'
import { Icon } from '../assistant/icons'
import { Group, Row } from '../assistant/ui'
import { useT } from '../i18n'
import { UpdateNeeded } from '../update/UpdateNeeded'
import { getVaultApi } from './client'
import './notes.css'

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; status: VaultStatus }
  | { state: 'outdated'; missing: FeatureMissing }
  | { state: 'failed'; error: string }

type Notice = { tone: 'ok' | 'error'; text: string }

function GitDialog({
  path,
  onCancel,
  onConfirm,
}: {
  path: string | null
  onCancel(): void
  onConfirm(path: string): void
}) {
  const t = useT()
  const container = usePortalContainer()
  return (
    <Dialog.Root open={path !== null} onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">
              <Icon name="alert" size={16} />
              {t('notes.settings.gitTitle')}
            </Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              {t('notes.settings.gitBody', { path: path ?? '' })}
            </Dialog.Description>
            <div className="confirm-dialog-actions">
              <Dialog.Close asChild>
                <button type="button" className="text-button">
                  {t('common.cancel')}
                </button>
              </Dialog.Close>
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                onClick={() => path && onConfirm(path)}
              >
                {t('notes.settings.gitConfirm')}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function NotesSettings() {
  const t = useT()
  const fieldId = useId()
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void getVaultApi()
      .status()
      .then((result) => {
        if (!live) return
        if (result.ok) setLoaded({ state: 'ready', status: result.value })
        else if (result.code === 'outdated')
          setLoaded({ state: 'outdated', missing: result.missing })
        else setLoaded({ state: 'failed', error: result.error })
      })
    return () => {
      live = false
    }
  }, [])

  const switchVault = async (folder: string, initGit: boolean) => {
    setConfirming(null)
    setBusy(true)
    setNotice(null)
    const result = await getVaultApi().use({ path: folder, initGit })
    setBusy(false)
    if (result.ok) {
      setLoaded({ state: 'ready', status: result.value })
      setNotice({ tone: 'ok', text: t('notes.settings.switched', { path: result.value.path }) })
      setPath('')
      return
    }
    if (result.code === 'conflict' && !initGit) {
      setNotice(null)
      setConfirming(folder)
      return
    }
    setNotice({ tone: 'error', text: t('notes.settings.useFailed', { error: result.error }) })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const folder = path.trim()
    if (folder) void switchVault(folder, false)
  }

  return (
    <>
      <Group title={t('notes.settings.vault')}>
        {loaded.state === 'loading' && (
          <p className="settings-row-description">{t('common.loading')}</p>
        )}
        {loaded.state === 'outdated' && <UpdateNeeded missing={loaded.missing} />}
        {loaded.state === 'failed' && (
          <p className="documents-alert" role="alert">
            {t('notes.failed', { error: loaded.error })}
          </p>
        )}
        {loaded.state === 'ready' && (
          <>
            <Row
              label={t('notes.settings.folder')}
              description={t('notes.settings.folderDescription')}
            >
              <code className="notes-settings-path">{loaded.status.path}</code>
            </Row>
            <Row
              label={t('notes.settings.history')}
              description={t('notes.settings.count', { count: loaded.status.notes })}
            >
              <span className="notes-settings-git">
                {loaded.status.git ? t('notes.settings.gitOn') : t('notes.settings.gitOff')}
              </span>
            </Row>
          </>
        )}
      </Group>
      <section className="settings-group" aria-labelledby={`${fieldId}-title`}>
        <h4 className="settings-group-title" id={`${fieldId}-title`}>
          {t('notes.settings.useExisting')}
        </h4>
        <form className="settings-card" onSubmit={submit}>
          <div className="settings-row">
            <div className="settings-row-text">
              <label className="settings-row-label" htmlFor={fieldId}>
                {t('notes.settings.path')}
              </label>
              <span className="settings-row-description">
                {t('notes.settings.pathDescription')}
              </span>
            </div>
            <div className="settings-row-control">
              <input
                id={fieldId}
                className="text-input"
                autoComplete="off"
                spellCheck={false}
                placeholder="/vaults/Notes"
                value={path}
                onChange={(event) => setPath(event.target.value)}
              />
            </div>
          </div>
          <div className="inline-controls notes-settings-actions">
            <button
              type="submit"
              className="text-button"
              data-variant="primary"
              disabled={busy || path.trim() === ''}
            >
              {busy ? t('notes.settings.switching') : t('notes.settings.use')}
            </button>
          </div>
          {notice && (
            <div
              className="status-line"
              data-tone={notice.tone}
              role={notice.tone === 'error' ? 'alert' : 'status'}
            >
              <span className="status-line-dot" aria-hidden="true" />
              <span>{notice.text}</span>
            </div>
          )}
        </form>
      </section>
      <GitDialog
        path={confirming}
        onCancel={() => setConfirming(null)}
        onConfirm={(folder) => void switchVault(folder, true)}
      />
    </>
  )
}
