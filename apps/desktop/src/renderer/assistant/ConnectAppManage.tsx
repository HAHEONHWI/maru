import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as Switch from '@radix-ui/react-switch'
import { useEffect, useId, useRef, useState } from 'react'
import {
  connectionAddress,
  isSlug,
  SERVER_TOOL_EFFECTS,
  TOOL_EFFECT_LABEL,
  type ServerCatalogPart,
  type ServerConnection,
  type ServerConnector,
  type ServerConnectorResult,
  type ServerConnectorsApi,
  type ServerConnectorTool,
  type ServerToolEffect,
} from '../../shared/server-connectors'
import { useT } from '../i18n'
import { SignInForm, type SignInTarget } from './ConnectionSignIn'
import { ConfirmDialog, type Confirm } from './ConnectorConfirm'
import { usePortalContainer } from './context'
import { Icon } from './icons'
import { ConnectionStateLine, StatusLine } from './connectorStatus'
import { needsAttention } from './connect-apps'
import { Fold } from './connect-fold'
import { effectCounts, permissionSummary, toolGroups, type ToolGroup } from './connect-permissions'
import { resultNotice, type Notice } from './connectorView'

type Panel = 'rename' | 'notes' | null

function accountName(connector: ServerConnector, connection: ServerConnection): string {
  return connection.account ?? connector.title
}

function AccountRow({
  api,
  connector,
  connection,
  focused,
  disabled,
  onSignIn,
  onSignOut,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  connection: ServerConnection
  focused: boolean
  disabled: boolean
  onSignIn(connection: ServerConnection): void
  onSignOut(connection: ServerConnection): void
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const container = usePortalContainer()
  const root = useRef<HTMLLIElement>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [label, setLabel] = useState(connection.label)
  const [notes, setNotes] = useState(connection.notes)
  const [busy, setBusy] = useState(false)
  const ids = { label: useId(), notes: useId() }
  const name = accountName(connector, connection)
  const address = connectionAddress(connection)
  const off = disabled || busy
  const failing = needsAttention(connection)
  const canSignIn = connector.auth !== 'local' && (failing || connection.state === 'loading')

  useEffect(() => {
    if (focused) root.current?.scrollIntoView?.({ block: 'nearest' })
  }, [focused])

  const run = async (action: () => Promise<ServerConnectorResult>, after?: () => void) => {
    setBusy(true)
    const result = await action()
    onNotice(resultNotice(result))
    setBusy(false)
    if (result.ok) after?.()
  }

  const labelOk = isSlug(label) && label !== connection.label

  return (
    <li
      ref={root}
      className="connect-account"
      data-state={connection.state}
      data-focused={focused ? 'true' : undefined}
      aria-label={`${name} ${address}`}
    >
      <div className="connect-account-row">
        <div className="connect-account-text">
          <span className="connect-account-name">
            {name}
            {connection.isDefault && (
              <span className="devices-badge">{t('connectors.defaultBadge')}</span>
            )}
          </span>
          <span className="connect-account-address">{address}</span>
          <ConnectionStateLine connection={connection} />
        </div>
        <div className="connect-account-actions">
          {canSignIn && (
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              aria-label={t('connectors.signInAgainFor', { address })}
              disabled={off}
              onClick={() => onSignIn(connection)}
            >
              {t('connectors.signInAgain')}
            </button>
          )}
          {connection.state === 'error' && connector.auth !== 'local' && (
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
          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              className="icon-button"
              data-size="sm"
              aria-label={t('connectors.accountActions', { address })}
              disabled={disabled}
            >
              <Icon name="more" size={16} />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal container={container}>
              <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
                {!connection.isDefault && (
                  <DropdownMenu.Item
                    className="menu-item"
                    disabled={off}
                    onSelect={() =>
                      void run(() => api.updateConnection({ id: connection.id, default: true }))
                    }
                  >
                    {t('connectors.makeDefault')}
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  className="menu-item"
                  disabled={off}
                  onSelect={() => {
                    setLabel(connection.label)
                    setPanel('rename')
                  }}
                >
                  {t('connectors.rename')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="menu-item"
                  disabled={off}
                  onSelect={() => {
                    setNotes(connection.notes)
                    setPanel('notes')
                  }}
                >
                  {t('connectors.notes')}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="menu-item"
                  disabled={off}
                  onSelect={() => onSignOut(connection)}
                >
                  {t('connectors.signOut')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {panel === 'rename' && (
        <form
          className="connect-account-panel"
          onSubmit={(event) => {
            event.preventDefault()
            if (!labelOk) return
            void run(
              () => api.updateConnection({ id: connection.id, label }),
              () => setPanel(null),
            )
          }}
        >
          <label className="connect-account-panel-label" htmlFor={ids.label}>
            {t('connectors.renameLabel')}
          </label>
          <input
            id={ids.label}
            className="text-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            value={label}
            aria-invalid={label !== '' && !isSlug(label)}
            onChange={(event) => setLabel(event.target.value.toLowerCase())}
          />
          <span className="connect-account-panel-hint">{t('connectors.labelHint')}</span>
          <div className="inline-controls connect-account-panel-actions">
            <button type="button" className="text-button" onClick={() => setPanel(null)}>
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="text-button"
              data-variant="primary"
              disabled={off || !labelOk}
            >
              {busy ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </form>
      )}
      {panel === 'notes' && (
        <div className="connect-account-panel">
          <label className="connect-account-panel-label" htmlFor={ids.notes}>
            {t('connectors.notes')}
          </label>
          <span className="connect-account-panel-hint">{t('connectors.notesHint')}</span>
          <textarea
            id={ids.notes}
            className="connector-notes"
            value={notes}
            maxLength={8000}
            disabled={off}
            onChange={(event) => setNotes(event.target.value)}
          />
          <div className="inline-controls connect-account-panel-actions">
            <button type="button" className="text-button" onClick={() => setPanel(null)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={off || notes === connection.notes}
              onClick={() =>
                void run(
                  () => api.updateConnection({ id: connection.id, notes }),
                  () => setPanel(null),
                )
              }
            >
              {busy ? t('common.saving') : t('connectors.saveNotes')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function ConnectorAccounts({
  api,
  connector,
  heading,
  focus,
  gateway,
  disabled,
  onSignOut,
  onRemove,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  heading: boolean
  focus: string | null
  gateway: string
  disabled: boolean
  onSignOut(connection: ServerConnection): void
  onRemove(connector: ServerConnector): void
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const [signIn, setSignIn] = useState<SignInTarget | null>(null)
  const [toggling, setToggling] = useState(false)
  const toggle = async (enabled: boolean) => {
    setToggling(true)
    onNotice(resultNotice(await api.update({ id: connector.id, enabled })))
    setToggling(false)
  }
  const local = connector.auth === 'local'
  return (
    <div className="connect-accounts-group" data-enabled={connector.enabled}>
      {heading && (
        <div className="connect-accounts-head">
          <span className="connect-accounts-title">{connector.title}</span>
        </div>
      )}
      {connector.connections.length === 0 && signIn === null && (
        <p className="connect-apps-description connect-accounts-empty">
          {local
            ? t('connectors.localSignIn', { name: connector.title })
            : t('connectors.noAccount')}
        </p>
      )}
      {connector.connections.length > 0 && (
        <ul className="connect-accounts-list" aria-label={t('connectors.accounts')}>
          {connector.connections.map((connection) => (
            <AccountRow
              key={connection.id}
              api={api}
              connector={connector}
              connection={connection}
              focused={focus === connection.id}
              disabled={disabled || !connector.enabled}
              onSignIn={(target) => setSignIn({ connection: target })}
              onSignOut={onSignOut}
              onNotice={onNotice}
            />
          ))}
        </ul>
      )}
      {signIn !== null ? (
        <SignInForm
          key={signIn.connection?.id ?? 'new'}
          api={api}
          connector={connector}
          target={signIn}
          gateway={gateway}
          disabled={disabled}
          onDone={(done) => {
            setSignIn(null)
            if (done) onNotice(done)
          }}
        />
      ) : (
        <div className="connect-accounts-actions">
          {!local && (
            <button
              type="button"
              className="text-button"
              aria-label={t('connectors.addAccountFor', { name: connector.title })}
              disabled={disabled || !connector.enabled}
              onClick={() => setSignIn({ connection: null })}
            >
              {t('connectors.addAccount')}
            </button>
          )}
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
      )}
    </div>
  )
}

function permissionConnection(connector: ServerConnector): ServerConnection | null {
  const withTools = connector.connections.filter((connection) => connection.tools.length > 0)
  return withTools.find((connection) => connection.isDefault) ?? withTools[0] ?? null
}

function EffectSelect({
  label,
  value,
  disabled,
  onChoose,
}: {
  label: string
  value: ServerToolEffect
  disabled: boolean
  onChoose(effect: ServerToolEffect): void
}) {
  const t = useT()
  return (
    <select
      className="text-input connect-tool-rule"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => {
        const next = SERVER_TOOL_EFFECTS.find((effect) => effect === event.target.value)
        if (next && next !== value) onChoose(next)
      }}
    >
      {SERVER_TOOL_EFFECTS.map((effect) => (
        <option key={effect} value={effect}>
          {t(TOOL_EFFECT_LABEL[effect])}
        </option>
      ))}
    </select>
  )
}

function ToolRule({
  api,
  connector,
  tool,
  disabled,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  tool: ServerConnectorTool
  disabled: boolean
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const choose = async (effect: ServerToolEffect) => {
    setBusy(true)
    onNotice(
      resultNotice(await api.update({ id: connector.id, tool: { name: tool.name, effect } })),
    )
    setBusy(false)
  }
  return (
    <li className="connect-tool">
      <span className="connect-tool-text">
        <span className="connect-tool-name">{tool.title}</span>
        {tool.description && <span className="connect-tool-description">{tool.description}</span>}
      </span>
      <EffectSelect
        label={t('connectors.ruleFor', { name: tool.title })}
        value={tool.effect}
        disabled={disabled || busy}
        onChoose={(effect) => void choose(effect)}
      />
    </li>
  )
}

function GroupRules({
  api,
  connector,
  group,
  scope,
  disabled,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  group: ToolGroup
  scope: string
  disabled: boolean
  onNotice(notice: Notice): void
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const move = async (from: ServerToolEffect, to: ServerToolEffect) => {
    setBusy(true)
    let result: ServerConnectorResult | null = null
    for (const tool of group.tools.filter((item) => item.effect === from)) {
      result = await api.update({ id: connector.id, tool: { name: tool.name, effect: to } })
      if (!result.ok) break
    }
    if (result) onNotice(resultNotice(result))
    setBusy(false)
  }
  return (
    <>
      <ul className="connect-tools">
        {SERVER_TOOL_EFFECTS.filter((effect) => group.counts[effect] > 0).map((effect) => {
          const name = t(TOOL_EFFECT_LABEL[effect])
          return (
            <li key={effect} className="connect-tool connect-bucket">
              <span className="connect-tool-name">
                {t('connectors.permissions.bucket', {
                  effect: name,
                  tools: t('connectors.summary.tools', { count: group.counts[effect] }),
                })}
              </span>
              <EffectSelect
                label={t('connectors.ruleForBucket', { effect: name, name: scope })}
                value={effect}
                disabled={disabled || busy}
                onChoose={(next) => void move(effect, next)}
              />
            </li>
          )
        })}
      </ul>
      <Fold title={t('connectors.eachTool')} label={t('connectors.eachToolIn', { name: scope })}>
        <ul className="connect-tools">
          {group.tools.map((tool) => (
            <ToolRule
              key={tool.name}
              api={api}
              connector={connector}
              tool={tool}
              disabled={disabled || busy}
              onNotice={onNotice}
            />
          ))}
        </ul>
      </Fold>
    </>
  )
}

function ConnectorPermissions({
  api,
  connector,
  connection,
  parts,
  heading,
  disabled,
  onNotice,
}: {
  api: ServerConnectorsApi
  connector: ServerConnector
  connection: ServerConnection
  parts: readonly ServerCatalogPart[]
  heading: boolean
  disabled: boolean
  onNotice(notice: Notice): void
}) {
  const groups = toolGroups(connection.tools, parts, connector.title)
  const off = disabled || !connector.enabled
  return (
    <div className="connect-permissions-group">
      {heading && <span className="connect-accounts-title">{connector.title}</span>}
      {groups.length > 1
        ? groups.map((group) => (
            <Fold
              key={group.key}
              title={group.title}
              label={`${connector.title} ${group.title}`}
              summary={permissionSummary(group.counts)}
            >
              <GroupRules
                api={api}
                connector={connector}
                group={group}
                scope={group.title}
                disabled={off}
                onNotice={onNotice}
              />
            </Fold>
          ))
        : groups.map((group) => (
            <GroupRules
              key={group.key}
              api={api}
              connector={connector}
              group={group}
              scope={connector.title}
              disabled={off}
              onNotice={onNotice}
            />
          ))}
    </div>
  )
}

export function ConnectAppManage({
  api,
  connectors,
  parts,
  focus,
  gateway,
  disabled,
}: {
  api: ServerConnectorsApi
  connectors: readonly ServerConnector[]
  parts: readonly ServerCatalogPart[]
  focus: string | null
  gateway: string
  disabled: boolean
}) {
  const t = useT()
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  if (connectors.length === 0) return null

  const decide = async (chosen: Confirm) => {
    setConfirm(null)
    setNotice(
      resultNotice(
        chosen.kind === 'remove'
          ? await api.remove(chosen.connector.id)
          : await api.signOut(chosen.connection.id),
      ),
    )
  }

  const several = connectors.length > 1
  const permissions = connectors.flatMap((connector) => {
    const connection = permissionConnection(connector)
    return connection ? [{ connector, connection }] : []
  })

  return (
    <>
      <section className="connect-apps-section" aria-label={t('connectors.accounts')}>
        <h3 className="connect-apps-heading">{t('connectors.accounts')}</h3>
        {connectors.map((connector) => (
          <ConnectorAccounts
            key={connector.id}
            api={api}
            connector={connector}
            heading={several}
            focus={focus}
            gateway={gateway}
            disabled={disabled}
            onSignOut={(connection) => setConfirm({ kind: 'sign-out', connection })}
            onRemove={(target) =>
              setConfirm({
                kind: 'remove',
                connector: target,
                siblings: connectors.filter(
                  (item) => target.plugin !== null && item.plugin === target.plugin,
                ),
              })
            }
            onNotice={setNotice}
          />
        ))}
        {notice && <StatusLine notice={notice} />}
      </section>
      {permissions.length > 0 && (
        <Fold
          section
          title={t('connectors.permissions')}
          summary={permissionSummary(
            effectCounts(permissions.flatMap(({ connection }) => connection.tools)),
          )}
        >
          <p className="connect-apps-description">{t('connectors.permissionsHint')}</p>
          {permissions.map(({ connector, connection }) => (
            <ConnectorPermissions
              key={connector.id}
              api={api}
              connector={connector}
              connection={connection}
              parts={parts}
              heading={permissions.length > 1}
              disabled={disabled}
              onNotice={setNotice}
            />
          ))}
        </Fold>
      )}
      <ConfirmDialog
        confirm={confirm}
        onCancel={() => setConfirm(null)}
        onConfirm={(chosen) => void decide(chosen)}
      />
    </>
  )
}
