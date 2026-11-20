import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Switch from '@radix-ui/react-switch'
import { useId, useState, type FormEvent } from 'react'
import {
  connectionAddress,
  isSlug,
  SERVER_TOOL_EFFECTS,
  TOOL_EFFECT_LABEL,
  type ServerConnection,
  type ServerConnector,
  type ServerConnectorResult,
  type ServerConnectorsApi,
  type ServerToolEffect,
} from '../../shared/server-connectors'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import { ConnectorAddForms } from './ConnectorAddForms'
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
  const container = usePortalContainer()
  let title = ''
  let description = ''
  let action = ''
  if (confirm?.kind === 'remove') {
    const others = confirm.siblings.filter((item) => item.id !== confirm.connector.id)
    title = `Remove ${confirm.connector.title}?`
    action = 'Remove'
    description =
      confirm.connector.plugin === null
        ? 'Every account of this connector is signed out and its keys are deleted from Maru Server. Bots can no longer reach it.'
        : `This removes the ${confirm.connector.plugin} plugin${others.length > 0 ? ` with ${others.map((item) => item.title).join(', ')}` : ''}, every account and key of its connectors, and its skills. Bots can no longer reach them.`
  } else if (confirm?.kind === 'sign-out') {
    title = `Sign out ${connectionAddress(confirm.connection)}?`
    action = 'Sign out'
    description = confirm.connection.isDefault
      ? 'Its credential is deleted from Maru Server. Calls without a label move to the oldest remaining account.'
      : 'Its credential is deleted from Maru Server. Sign in again to use it.'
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
                  Cancel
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

function EffectMenu({
  tool,
  disabled,
  onChange,
}: {
  tool: ServerConnection['tools'][number]
  disabled: boolean
  onChange(effect: ServerToolEffect): void
}) {
  const container = usePortalContainer()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="control-chip"
        disabled={disabled}
        aria-label={`Effect of ${tool.title}: ${TOOL_EFFECT_LABEL[tool.effect]}`}
      >
        {TOOL_EFFECT_LABEL[tool.effect]}
        <Icon name="chevronDown" size={12} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" align="end" sideOffset={6} collisionPadding={8}>
          <DropdownMenu.RadioGroup
            value={tool.effect}
            onValueChange={(value) => {
              const effect = SERVER_TOOL_EFFECTS.find((item) => item === value)
              if (effect && effect !== tool.effect) onChange(effect)
            }}
          >
            {SERVER_TOOL_EFFECTS.map((effect) => (
              <DropdownMenu.RadioItem key={effect} value={effect} className="menu-item choice-item">
                <span className="choice-text">
                  <span className="menu-item-title">{TOOL_EFFECT_LABEL[effect]}</span>
                </span>
                <DropdownMenu.ItemIndicator className="choice-check">
                  <Icon name="check" size={14} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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
            ? 'Calls that name only the connector use this account.'
            : `Calls that name only ${connector.id} use another account.`}
        </span>
        {!connection.isDefault && (
          <button
            type="button"
            className="text-button"
            aria-label={`Make ${address} the default`}
            disabled={disabled}
            onClick={onDefault}
          >
            Make default
          </button>
        )}
        <button
          type="button"
          className="text-button"
          data-variant="danger"
          aria-label={`Sign out ${address}`}
          disabled={disabled}
          onClick={onSignOut}
        >
          Sign out
        </button>
      </div>
      <label className="settings-row-label" htmlFor={notesId}>
        Notes for bots
      </label>
      <span className="settings-row-description">
        What this account is for, such as “the company workspace”. Bots read it when they search
        this connector.
      </span>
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
          {saving ? 'Saving…' : 'Save notes'}
        </button>
      </div>
      <span className="settings-row-label">Tools</span>
      {connection.tools.length === 0 ? (
        <span className="settings-row-description">
          No tools listed yet. Test the account to list them.
        </span>
      ) : (
        <ul className="connector-tools" aria-label={`${address} tools`}>
          {connection.tools.map((tool) => (
            <li key={tool.name} className="connector-tool">
              <span className="connector-tool-text">
                <span className="connector-tool-name">{tool.title}</span>
                {tool.description && (
                  <span className="connector-tool-description">{tool.description}</span>
                )}
              </span>
              <EffectMenu
                tool={tool}
                disabled={disabled}
                onChange={(effect) =>
                  void api
                    .update({ id: connector.id, tool: { name: tool.name, effect } })
                    .then((result) =>
                      onNotice(
                        result.ok
                          ? {
                              tone: 'ok',
                              text: `${tool.title} is now ${TOOL_EFFECT_LABEL[effect]}.`,
                            }
                          : resultNotice(result),
                      ),
                    )
                }
              />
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
      aria-label={address}
    >
      <div className="settings-row connector-connection-row">
        <div className="settings-row-text">
          <span className="settings-row-label">
            {address}
            {connection.isDefault && <span className="devices-badge">Default</span>}
          </span>
          <ConnectionStateLine connection={connection} />
        </div>
        <div className="settings-row-control">
          <div className="inline-controls connector-actions">
            {needsSignIn && connector.auth !== 'local' && (
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                aria-label={`Sign in ${address}`}
                disabled={off}
                onClick={() => onSignIn(connection)}
              >
                {connector.auth === 'key' ? 'Enter key' : 'Sign in'}
              </button>
            )}
            {connection.state === 'error' && (
              <button
                type="button"
                className="text-button"
                aria-label={`Retry ${address}`}
                disabled={off}
                onClick={() => void run(() => api.test(connection.id))}
              >
                Retry
              </button>
            )}
            {connection.state === 'connected' && (
              <button
                type="button"
                className="text-button"
                aria-label={`Test ${address}`}
                disabled={off}
                onClick={() => void run(() => api.test(connection.id))}
              >
                {busy ? 'Testing…' : 'Test'}
              </button>
            )}
            <button
              type="button"
              className="text-button"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} details for ${address}`}
              onClick={() => setOpen((value) => !value)}
            >
              Details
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
  const existing = target.connection
  const [label, setLabel] = useState(
    existing?.label ?? target.label ?? (connector.connections.length === 0 ? 'default' : ''),
  )
  const [fields, setFields] = useState<Record<string, string>>({})
  const [ownApp, setOwnApp] = useState(target.ownApp ?? false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const ids = { label: useId(), client: useId(), secret: useId(), field: useId() }
  const labelOk = isSlug(label)
  const missingKey =
    connector.auth === 'key' &&
    connector.keyFields.some((field) => field.secret && !(fields[field.id] ?? '').trim())
  const ready = labelOk && !missingKey && (!ownApp || clientId.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setNotice(
      connector.auth === 'oauth'
        ? { tone: 'pending', text: `Finish signing in to ${connector.title} in your browser…` }
        : { tone: 'pending', text: `Checking ${connector.id}/${label}…` },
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
    setNotice(resultNotice(result))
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
              ? `Sign in ${connectionAddress(existing)}`
              : `Add a ${connector.title} account`}
          </label>
          <span className="settings-row-description">
            A short label bots use to name this account, such as work or personal. Lowercase
            letters, digits, and hyphens.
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
                {field.secret
                  ? 'Sealed on Maru Server. It is never shown again or sent to a bot.'
                  : 'Saved as a setting of this account.'}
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
      {connector.auth === 'oauth' && (
        <>
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">Use my own app</span>
              <span className="settings-row-description">
                For a service that needs an app you created, such as a Slack app or a Google Cloud
                client.
              </span>
            </div>
            <div className="settings-row-control">
              <Switch.Root
                className="switch"
                checked={ownApp}
                onCheckedChange={setOwnApp}
                aria-label="Use my own app"
              >
                <Switch.Thumb className="switch-thumb" />
              </Switch.Root>
            </div>
          </div>
          {ownApp && (
            <>
              <div className="settings-row">
                <div className="settings-row-text">
                  <label className="settings-row-label" htmlFor={ids.client}>
                    Client ID
                  </label>
                  <span className="settings-row-description">From the app you created.</span>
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
                    Client secret
                  </label>
                  <span className="settings-row-description">
                    Optional. Sealed on Maru Server with the sign-in.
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
          Cancel
        </button>
        <button
          type="submit"
          className="text-button"
          data-variant="primary"
          disabled={disabled || busy || !ready}
        >
          {busy
            ? connector.auth === 'oauth'
              ? 'Waiting for browser…'
              : 'Checking…'
            : connector.auth === 'oauth'
              ? 'Sign in'
              : 'Save'}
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
      ? `Custom · ${connector.target}`
      : `${connector.plugin} plugin · ${connector.target}`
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
              aria-label={`Turn ${connector.title} ${connector.enabled ? 'off' : 'on'}`}
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
            <button
              type="button"
              className="text-button"
              data-variant="danger"
              aria-label={`Remove ${connector.title}`}
              disabled={disabled}
              onClick={() => onRemove(connector)}
            >
              Remove
            </button>
          </div>
        </div>
      </div>
      {connector.connections.length === 0 && signIn === null && (
        <p className="settings-empty connector-empty">
          {connector.auth === 'local'
            ? `${connector.title} keeps its own sign-in. Sign in from a terminal on the server host.`
            : 'No account yet. Add one so bots can use it.'}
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
              aria-label={`Add ${connector.title} account`}
              disabled={disabled || !connector.enabled}
              onClick={() => {
                setNotice(null)
                setSignIn({ connection: null })
              }}
            >
              Add account
            </button>
          </div>
        )
      )}
      {notice && <StatusLine notice={notice} />}
    </section>
  )
}

export function ConnectorsSettings({ api: given }: { api?: ServerConnectorsApi | null }) {
  const fallback = useServerConnectorsApi()
  const api = given === undefined ? fallback : given
  const snapshot = useServerConnectors(api)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [catalogTick, setCatalogTick] = useState(0)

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
        <p className="settings-empty">Loading connectors from Maru Server…</p>
      </div>
    )
  else if (snapshot.state === 'failed')
    body = (
      <div className="settings-card">
        <StatusLine
          notice={{ tone: 'error', text: `Couldn’t list connectors: ${snapshot.error}` }}
        />
      </div>
    )
  else if (!connectors)
    body = (
      <div className="settings-card">
        <p className="settings-empty">Maru Server is not connected.</p>
      </div>
    )
  else if (connectors.length === 0)
    body = (
      <div className="settings-card">
        <p className="settings-empty">
          No connectors yet. Install one from the catalog below or add your own.
        </p>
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
      <p className="settings-lede">
        Connectors let Maru Server bots use your services. They belong to the server account, so
        every server bot shares them. Sign-in runs on this computer and the credential is sealed on
        Maru Server.
      </p>
      <section className="settings-group" aria-labelledby="connectors-installed-title">
        <h4 className="settings-group-title" id="connectors-installed-title">
          Connectors
        </h4>
        <div className="connector-list">{body}</div>
        {snapshot.state === 'offline' && connectors && (
          <StatusLine
            notice={{
              tone: 'error',
              text: 'Maru Server is not connected. Reconnect to change connectors.',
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
