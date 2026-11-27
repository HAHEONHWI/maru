import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { useId, useState, type FormEvent } from 'react'
import {
  googleMcpEnabled,
  isGoogleAccountUrl,
  isGoogleWorkspaceUrl,
} from '../../shared/google-workspace'
import { formatList, useT } from '../i18n'
import {
  connectionAddress,
  isSlug,
  type ServerConnection,
  type ServerConnector,
  type ServerConnectorResult,
  type ServerConnectorsApi,
} from '../../shared/server-connectors'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import { ConnectAppsDialog } from './ConnectApps'
import { ConnectorAddForms } from './ConnectorAddForms'
import { GoogleClientGuide } from './GoogleClientGuide'
import { ConnectionStateLine, StatusLine } from './connectorStatus'
import { resultNotice, type Notice } from './connectorView'
import { useServerConnectors, useServerConnectorsApi } from './useServerConnectors'

type Confirm =
  | { kind: 'remove'; connector: ServerConnector; siblings: readonly ServerConnector[] }
  | { kind: 'sign-out'; connection: ServerConnection }

function ConfirmDialog({
  confirm,
  onCancel,
  onConfirm,
}: {
  confirm: Confirm | null
  onCancel(): void
  onConfirm(confirm: Confirm): void
}) {
  const t = useT()
  const container = usePortalContainer()
  let title = ''
  let description = ''
  let action = ''
  if (confirm?.kind === 'remove') {
    const others = confirm.siblings.filter((item) => item.id !== confirm.connector.id)
    title = t('connectors.confirm.removeTitle', { name: confirm.connector.title })
    action = t('common.remove')
    description =
      confirm.connector.plugin === null
        ? t('connectors.confirm.removeCustom')
        : others.length > 0
          ? t('connectors.confirm.removePluginWith', {
              plugin: confirm.connector.plugin,
              others: formatList(others.map((item) => item.title)),
            })
          : t('connectors.confirm.removePlugin', { plugin: confirm.connector.plugin })
  } else if (confirm?.kind === 'sign-out') {
    title = t('connectors.confirm.signOutTitle', {
      address: connectionAddress(confirm.connection),
    })
    action = t('connectors.signOut')
    description = confirm.connection.isDefault
      ? t('connectors.confirm.signOutDefault')
      : t('connectors.confirm.signOutOther')
  }
  return (
    <Dialog.Root open={confirm !== null} onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">
              <Icon name="alert" size={16} />
              {title}
            </Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              {description}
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
                data-variant="danger"
                onClick={() => confirm && onConfirm(confirm)}
              >
                {action}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ConnectionDetails({
  api,
  connector,
  connection,
  disabled,
  onDefault,
  onSignOut,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  connection: ServerConnection
  disabled: boolean
  onDefault(): void
  onSignOut(): void
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const address = connectionAddress(connection)
  const [notes, setNotes] = useState(connection.notes)
  const [saving, setSaving] = useState(false)
  const notesId = useId()
  const save = async () => {
    setSaving(true)
    onNotice(resultNotice(await api.updateConnection({ id: connection.id, notes })))
    setSaving(false)
  }
  return (
    <div className="connector-details">
      <div className="inline-controls connector-details-head">
        <span className="settings-row-description">
          {connection.isDefault
            ? t('connectors.defaultAccountHint')
            : t('connectors.otherAccountHint', { connector: connector.id })}
        </span>
        {!connection.isDefault && (
          <button
            type="button"
            className="text-button"
            aria-label={t('connectors.makeDefaultFor', { address })}
            disabled={disabled}
            onClick={onDefault}
          >
            {t('connectors.makeDefault')}
          </button>
        )}
        <button
          type="button"
          className="text-button"
          data-variant="danger"
          aria-label={t('connectors.signOutFor', { address })}
          disabled={disabled}
          onClick={onSignOut}
        >
          {t('connectors.signOut')}
        </button>
      </div>
      <label className="settings-row-label" htmlFor={notesId}>
        {t('connectors.notes')}
      </label>
      <span className="settings-row-description">{t('connectors.notesHint')}</span>
      <textarea
        id={notesId}
        className="connector-notes"
        value={notes}
        maxLength={8000}
        disabled={disabled}
        onChange={(event) => setNotes(event.target.value)}
      />
      <div className="inline-controls connector-details-actions">
        <button
          type="button"
          className="text-button"
          disabled={disabled || saving || notes === connection.notes}
          onClick={() => void save()}
        >
          {saving ? t('common.saving') : t('connectors.saveNotes')}
        </button>
      </div>
      <span className="settings-row-label">{t('connectors.tools')}</span>
      {connection.tools.length === 0 ? (
        <span className="settings-row-description">{t('connectors.noTools')}</span>
      ) : (
        <ul className="connector-tools" aria-label={t('connectors.toolsFor', { address })}>
          {connection.tools.map((tool) => (
            <li key={tool.name} className="connector-tool">
              <span className="connector-tool-text">
                <span className="connector-tool-name">{tool.title}</span>
                {tool.description && (
                  <span className="connector-tool-description">{tool.description}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ConnectionRow({
  api,
  connector,
  connection,
  disabled,
  onSignIn,
  onSignOut,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  connection: ServerConnection
  disabled: boolean
  onSignIn(connection: ServerConnection): void
  onSignOut(connection: ServerConnection): void
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const address = connectionAddress(connection)
  const run = async (action: () => Promise<ServerConnectorResult>) => {
    setBusy(true)
    onNotice(resultNotice(await action()))
    setBusy(false)
  }
  const needsSignIn = connection.state === 'needs_auth' || connection.state === 'needs_permission'
  const off = disabled || busy
  return (
    <div
      className="connector-connection"
      data-state={connection.state}
      role="group"
      aria-label={connection.account ? `${address} ${connection.account}` : address}
    >
      <div className="settings-row connector-connection-row">
        <div className="settings-row-text">
          <span className="settings-row-label">
            {address}
            {connection.isDefault && (
              <span className="devices-badge">{t('connectors.defaultBadge')}</span>
            )}
          </span>
          {connection.account && <span className="connector-account">{connection.account}</span>}
          <ConnectionStateLine connection={connection} />
        </div>
        <div className="settings-row-control">
          <div className="inline-controls connector-actions">
            {needsSignIn && connector.auth !== 'local' && (
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                aria-label={t('connectors.signInFor', { address })}
                disabled={off}
                onClick={() => onSignIn(connection)}
              >
                {connector.auth === 'key' ? t('connectors.enterKey') : t('connectors.signIn')}
              </button>
            )}
            {connection.state === 'error' && (
              <button
                type="button"
                className="text-button"
                aria-label={t('connectors.retryFor', { address })}
                disabled={off}
                onClick={() => void run(() => api.test(connection.id))}
              >
                {t('common.retry')}
              </button>
            )}
            {connection.state === 'connected' && (
              <button
                type="button"
                className="text-button"
                aria-label={t('connectors.testFor', { address })}
                disabled={off}
                onClick={() => void run(() => api.test(connection.id))}
              >
                {busy ? t('connectors.testing') : t('connectors.test')}
              </button>
            )}
            <button
              type="button"
              className="text-button"
              aria-expanded={open}
              aria-label={
                open
                  ? t('connectors.hideDetailsFor', { address })
                  : t('connectors.showDetailsFor', { address })
              }
              onClick={() => setOpen((value) => !value)}
            >
              {t('connectors.details')}
            </button>
          </div>
        </div>
      </div>
      {open && (
        <ConnectionDetails
          api={api}
          connector={connector}
          connection={connection}
          disabled={off}
          onDefault={() =>
            void run(() => api.updateConnection({ id: connection.id, default: true }))
          }
          onSignOut={() => onSignOut(connection)}
          onNotice={onNotice}
        />
      )}
    </div>
  )
}

export type SignInTarget = {
  connection: ServerConnection | null
  label?: string
  ownApp?: boolean
}

export function SignInForm({
  api,
  connector,
  target,
  disabled,
  onDone,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  target: SignInTarget
  disabled: boolean
  onDone(notice: Notice | null): void
}) {
  const t = useT()
  const existing = target.connection
  const googleNew =
    existing === null &&
    target.label === undefined &&
    connector.auth === 'oauth' &&
    isGoogleAccountUrl(connector.target)
  const googleClient =
    googleMcpEnabled() && connector.auth === 'oauth' && isGoogleWorkspaceUrl(connector.target)
  const [label, setLabel] = useState(
    existing?.label ??
      target.label ??
      (googleNew || connector.connections.length > 0 ? '' : 'default'),
  )
  const [fields, setFields] = useState<Record<string, string>>({})
  const [ownApp, setOwnApp] = useState(target.ownApp ?? false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const ids = { label: useId(), client: useId(), secret: useId(), field: useId() }
  const labelOk = isSlug(label) || (googleNew && label === '')
  const missingKey =
    connector.auth === 'key' &&
    connector.keyFields.some((field) => field.secret && !(fields[field.id] ?? '').trim())
  const ready =
    labelOk &&
    !missingKey &&
    (!ownApp || clientId.trim() !== '') &&
    (!googleClient || !ownApp || clientSecret.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setNotice(
      connector.auth === 'oauth'
        ? { tone: 'pending', text: t('connectors.finishSignIn', { name: connector.title }) }
        : {
            tone: 'pending',
            text: t('connectors.checkingAddress', { address: `${connector.id}/${label}` }),
          },
    )
    const result = await api.connect({
      connector: connector.id,
      label,
      ...(existing ? { connection: existing.id } : {}),
      ...(connector.auth === 'key'
        ? {
            fields: connector.keyFields.map((field) => ({
              field: field.id,
              value: (fields[field.id] ?? '').trim(),
            })),
          }
        : {}),
      ...(ownApp && clientId.trim() ? { clientId: clientId.trim() } : {}),
      ...(ownApp && clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
    })
    setBusy(false)
    if (result.ok) {
      onDone(resultNotice(result))
      return
    }
    if (result.needsClient) setOwnApp(true)
    setNotice(
      result.needsClient && googleClient
        ? { tone: 'error', text: t('connectors.google.noDefault') }
        : resultNotice(result),
    )
  }

  const cancel = () => {
    if (busy) void api.cancel()
    onDone(null)
  }

  return (
    <form className="connector-signin" onSubmit={(event) => void submit(event)}>
      <div className="settings-row">
        <div className="settings-row-text">
          <label className="settings-row-label" htmlFor={ids.label}>
            {existing
              ? t('connectors.signInFor', { address: connectionAddress(existing) })
              : t('connectors.addAccountTitle', { name: connector.title })}
          </label>
          <span className="settings-row-description">
            {googleNew ? t('connectors.labelHintGoogle') : t('connectors.labelHint')}
          </span>
        </div>
        <div className="settings-row-control">
          <input
            id={ids.label}
            className="text-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            placeholder="work"
            value={label}
            disabled={existing !== null || target.label !== undefined}
            aria-invalid={label !== '' && !labelOk}
            onChange={(event) => setLabel(event.target.value.toLowerCase())}
          />
        </div>
      </div>
      {connector.auth === 'key' &&
        connector.keyFields.map((field) => (
          <div className="settings-row" key={field.id}>
            <div className="settings-row-text">
              <label className="settings-row-label" htmlFor={`${ids.field}-${field.id}`}>
                {field.label}
              </label>
              <span className="settings-row-description">
                {field.secret ? t('connectors.secretHint') : t('connectors.settingHint')}
              </span>
            </div>
            <div className="settings-row-control">
              <input
                id={`${ids.field}-${field.id}`}
                className="text-input"
                type={field.secret ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                value={fields[field.id] ?? ''}
                onChange={(event) => setFields({ ...fields, [field.id]: event.target.value })}
              />
            </div>
          </div>
        ))}
      {googleClient && !ownApp && (
        <p className="connector-google-note">{t('connectors.google.unverified')}</p>
      )}
      {connector.auth === 'oauth' && (
        <>
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">
                {googleClient ? t('connectors.google.ownClient') : t('connectors.ownApp')}
              </span>
              <span className="settings-row-description">
                {googleClient ? t('connectors.google.ownClientHint') : t('connectors.ownAppHint')}
              </span>
            </div>
            <div className="settings-row-control">
              <Switch.Root
                className="switch"
                checked={ownApp}
                onCheckedChange={setOwnApp}
                aria-label={
                  googleClient ? t('connectors.google.ownClient') : t('connectors.ownApp')
                }
              >
                <Switch.Thumb className="switch-thumb" />
              </Switch.Root>
            </div>
          </div>
          {ownApp && googleClient && <GoogleClientGuide />}
          {ownApp && (
            <>
              <div className="settings-row">
                <div className="settings-row-text">
                  <label className="settings-row-label" htmlFor={ids.client}>
                    {t('connectors.clientId')}
                  </label>
                  <span className="settings-row-description">{t('connectors.clientIdHint')}</span>
                </div>
                <div className="settings-row-control">
                  <input
                    id={ids.client}
                    className="text-input"
                    autoComplete="off"
                    spellCheck={false}
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                  />
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-text">
                  <label className="settings-row-label" htmlFor={ids.secret}>
                    {t('connectors.clientSecret')}
                  </label>
                  <span className="settings-row-description">
                    {googleClient
                      ? t('connectors.google.secretHint')
                      : t('connectors.clientSecretHint')}
                  </span>
                </div>
                <div className="settings-row-control">
                  <input
                    id={ids.secret}
                    className="text-input"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={clientSecret}
                    onChange={(event) => setClientSecret(event.target.value)}
                  />
                </div>
              </div>
            </>
          )}
        </>
      )}
      <div className="inline-controls connector-form-actions">
        <button type="button" className="text-button" onClick={cancel}>
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          className="text-button"
          data-variant="primary"
          disabled={disabled || busy || !ready}
        >
          {busy
            ? connector.auth === 'oauth'
              ? t('connectors.waitingBrowser')
              : t('connectors.checking')
            : connector.auth === 'oauth'
              ? t('connectors.signIn')
              : t('common.save')}
        </button>
      </div>
      {notice && <StatusLine notice={notice} />}
    </form>
  )
}

function ConnectorCard({
  api,
  connector,
  disabled,
  onRemove,
  onSignOut,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  disabled: boolean
  onRemove(connector: ServerConnector): void
  onSignOut(connection: ServerConnection): void
}) {
  const t = useT()
  const [signIn, setSignIn] = useState<SignInTarget | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [toggling, setToggling] = useState(false)
  const toggle = async (enabled: boolean) => {
    setToggling(true)
    setNotice(resultNotice(await api.update({ id: connector.id, enabled })))
    setToggling(false)
  }
  const source =
    connector.plugin === null
      ? t('connectors.sourceCustom', { target: connector.target })
      : t('connectors.sourcePlugin', { plugin: connector.plugin, target: connector.target })
  return (
    <section
      className="settings-card connector-card"
      data-enabled={connector.enabled}
      aria-label={connector.title}
    >
      <div className="settings-row connector-head">
        <div className="settings-row-text">
          <span className="settings-row-label">{connector.title}</span>
          <span className="settings-row-description connector-source">{source}</span>
        </div>
        <div className="settings-row-control">
          <div className="inline-controls connector-actions">
            <Switch.Root
              className="switch"
              checked={connector.enabled}
              disabled={disabled || toggling}
              onCheckedChange={(enabled) => void toggle(enabled)}
              aria-label={
                connector.enabled
                  ? t('connectors.turnOff', { name: connector.title })
                  : t('connectors.turnOn', { name: connector.title })
              }
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
            <button
              type="button"
              className="text-button"
              data-variant="danger"
              aria-label={t('connectors.removeFor', { name: connector.title })}
              disabled={disabled}
              onClick={() => onRemove(connector)}
            >
              {t('common.remove')}
            </button>
          </div>
        </div>
      </div>
      {connector.connections.length === 0 && signIn === null && (
        <p className="settings-empty connector-empty">
          {connector.auth === 'local'
            ? t('connectors.localSignIn', { name: connector.title })
            : t('connectors.noAccount')}
        </p>
      )}
      {connector.connections.map((connection) => (
        <ConnectionRow
          key={connection.id}
          api={api}
          connector={connector}
          connection={connection}
          disabled={disabled}
          onSignIn={(target) => setSignIn({ connection: target })}
          onSignOut={onSignOut}
          onNotice={setNotice}
        />
      ))}
      {signIn !== null ? (
        <SignInForm
          key={signIn.connection?.id ?? 'new'}
          api={api}
          connector={connector}
          target={signIn}
          disabled={disabled}
          onDone={(done) => {
            setSignIn(null)
            if (done) setNotice(done)
          }}
        />
      ) : (
        connector.auth !== 'local' && (
          <div className="inline-controls connector-add-account">
            <button
              type="button"
              className="text-button"
              aria-label={t('connectors.addAccountFor', { name: connector.title })}
              disabled={disabled || !connector.enabled}
              onClick={() => {
                setNotice(null)
                setSignIn({ connection: null })
              }}
            >
              {t('connectors.addAccount')}
            </button>
          </div>
        )
      )}
      {notice && <StatusLine notice={notice} />}
    </section>
  )
}

export function ConnectorsSettings({ api: given }: { api?: ServerConnectorsApi | null }) {
  const t = useT()
  const fallback = useServerConnectorsApi()
  const api = given === undefined ? fallback : given
  const snapshot = useServerConnectors(api)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [catalogTick, setCatalogTick] = useState(0)
  const [connectAppsOpen, setConnectAppsOpen] = useState(false)

  if (!api || snapshot.state === 'off') return null

  const connectors =
    snapshot.state === 'ready' || snapshot.state === 'offline' ? snapshot.connectors : null
  const offline = snapshot.state !== 'ready'

  const decide = async (chosen: Confirm) => {
    setConfirm(null)
    const result =
      chosen.kind === 'remove'
        ? await api.remove(chosen.connector.id)
        : await api.signOut(chosen.connection.id)
    setNotice(resultNotice(result))
    if (chosen.kind === 'remove') setCatalogTick((tick) => tick + 1)
  }

  let body
  if (snapshot.state === 'loading')
    body = (
      <div className="settings-card">
        <p className="settings-empty">{t('connectors.loading')}</p>
      </div>
    )
  else if (snapshot.state === 'failed')
    body = (
      <div className="settings-card">
        <StatusLine
          notice={{
            tone: 'error',
            text: t('connectors.listFailed', { error: snapshot.error }),
          }}
        />
      </div>
    )
  else if (!connectors)
    body = (
      <div className="settings-card">
        <p className="settings-empty">{t('connectors.serverOff')}</p>
      </div>
    )
  else if (connectors.length === 0)
    body = (
      <div className="settings-card">
        <p className="settings-empty">{t('connectors.empty')}</p>
      </div>
    )
  else
    body = connectors.map((connector) => (
      <ConnectorCard
        key={connector.id}
        api={api}
        connector={connector}
        disabled={offline}
        onRemove={(target) =>
          setConfirm({
            kind: 'remove',
            connector: target,
            siblings: connectors.filter(
              (item) => target.plugin !== null && item.plugin === target.plugin,
            ),
          })
        }
        onSignOut={(connection) => setConfirm({ kind: 'sign-out', connection })}
      />
    ))

  return (
    <div className="connectors-settings">
      <p className="settings-lede">{t('connectors.lede')}</p>
      <button
        type="button"
        className="text-button connect-apps-settings"
        data-variant="primary"
        onClick={() => setConnectAppsOpen(true)}
      >
        {t('connectors.connectApps')}
      </button>
      <ConnectAppsDialog api={api} open={connectAppsOpen} onOpenChange={setConnectAppsOpen} />
      <section className="settings-group" aria-labelledby="connectors-installed-title">
        <h4 className="settings-group-title" id="connectors-installed-title">
          {t('connectors.title')}
        </h4>
        <div className="connector-list">{body}</div>
        {snapshot.state === 'offline' && connectors && (
          <StatusLine
            notice={{
              tone: 'error',
              text: t('connectors.offlineNotice'),
            }}
          />
        )}
        {notice && <StatusLine notice={notice} />}
      </section>
      <ConnectorAddForms
        api={api}
        disabled={offline}
        refresh={catalogTick}
        installed={connectors ?? []}
      />
      <ConfirmDialog
        confirm={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={(chosen) => void decide(chosen)}
      />
    </div>
  )
}
