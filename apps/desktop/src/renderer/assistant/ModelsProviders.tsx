import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import {
  CONNECT_ITEMS,
  canSignInAgain,
  canSignOut,
  connectedServer,
  derivedAccountLabel,
  deviceActionInput,
  filterConnectItems,
  nextAccountId,
  providerRowNames,
  rowMeter,
  sameConnectProvider,
  shortProviderName,
  signInTarget,
  takenAccountIds,
  type ConnectItem,
  type RowMeter,
} from '../../shared/provider-rows'
import {
  isAgentStorageEngine,
  signInRowView,
  type SubscriptionAccountGroup,
  type SubscriptionActionResult,
  type SubscriptionDeviceState,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import { usageRingFor } from '../../shared/usage-ring-cache'
import { useT } from '../i18n'
import { useAssistant, usePortalContainer } from './context'
import { formatUsageWindow } from './format'
import { Icon } from './icons'
import './models-page.css'
import { providerMarkId } from './provider-mark-paths'
import { ProviderMark } from './provider-marks'
import { useSubscriptions } from './useSubscriptions'

const RING_RADIUS = 7
const RING_CIRC = 2 * Math.PI * RING_RADIUS
const NEED_SERVER = Symbol('need-server')

export function ModelsProviders({ onOpenConnection }: { onOpenConnection?(): void } = {}) {
  const { subscriptions } = useAssistant()
  const { snapshot, available, loading } = useSubscriptions()
  const [connectOpen, setConnectOpen] = useState(false)
  const [usageKey, setUsageKey] = useState<string | null>(null)
  const t = useT()

  if (!available || !subscriptions) {
    return <p className="models-status">{t('models.providers.needsDesktop')}</p>
  }

  const names = providerRowNames(snapshot.accounts)
  return (
    <section className="settings-group" aria-label={t('models.providers.title')}>
      <h4 className="settings-group-title">{t('models.providers.title')}</h4>
      <div className="settings-card models-providers">
        {loading ? <p className="models-status">{t('models.providers.loading')}</p> : null}
        {!loading && snapshot.accounts.length === 0 ? (
          <p className="models-status">{t('models.providers.empty')}</p>
        ) : null}
        <ul>
          {snapshot.accounts.map((group, index) => {
            const name = names[index]
            if (!name) return null
            return (
              <ProviderRow
                key={group.key}
                group={group}
                title={name.title}
                kindLine={name.kindLine}
                providerKey={name.providerKey}
                fresh={!loading}
                usageOpen={usageKey === group.key}
                api={subscriptions}
                onToggleUsage={() =>
                  setUsageKey((current) => (current === group.key ? null : group.key))
                }
              />
            )
          })}
          <li className="models-connect-row">
            <button
              type="button"
              className="models-connect-button"
              aria-expanded={connectOpen}
              onClick={() => setConnectOpen((open) => !open)}
            >
              {t('models.providers.connect')}
            </button>
          </li>
        </ul>
        {connectOpen ? (
          <ConnectPanel
            snapshot={snapshot}
            api={subscriptions}
            onOpenConnection={onOpenConnection}
            onClose={() => setConnectOpen(false)}
          />
        ) : null}
      </div>
    </section>
  )
}

function ProviderRow({
  group,
  title,
  kindLine,
  providerKey,
  fresh,
  usageOpen,
  api,
  onToggleUsage,
}: {
  group: SubscriptionAccountGroup
  title: string
  kindLine: string
  providerKey: string
  fresh: boolean
  usageOpen: boolean
  api: SubscriptionsApi
  onToggleUsage(): void
}) {
  const t = useT()
  const pending = group.devices.find((device) => device.signingIn)
  const meter: RowMeter = pending
    ? { kind: 'status', text: t('models.status.signingIn') }
    : rowMeter(group)
  const fraction =
    meter.kind === 'ring' && !meter.empty ? usageRingFor(group.key, meter.used, fresh) : null
  const shown = fraction !== null && fraction > 0 ? fraction : null
  const label = meterLabel(group.statusLabel, meter, shown)
  return (
    <li className="models-row" data-provider={providerKey} data-meter={meter.kind}>
      <ProviderMark id={providerMarkId(providerKey.replace(/^api:/, ''))} />
      <div>
        <div className="models-name">{title}</div>
        <div className="models-kind">{kindLine}</div>
      </div>
      <span className="models-meter">{shown !== null ? <UsageRing used={shown} /> : null}</span>
      <span className="models-status" title={label}>
        {label}
      </span>
      <RowMenu group={group} title={title} api={api} onUsage={onToggleUsage} />
      {usageOpen ? <UsageList group={group} title={title} /> : null}
      {pending ? <SignInStrip device={pending} api={api} /> : null}
    </li>
  )
}

function meterLabel(statusLabel: string, meter: RowMeter, shown: number | null): string {
  if (meter.kind === 'status') return meter.text
  if (shown !== null) return `${String(Math.round(shown * 100))}%`
  return statusLabel
}

function UsageRing({ used }: { used: number | null }) {
  const percent = used === null ? null : Math.round(used * 100)
  const offset = used === null ? RING_CIRC : RING_CIRC * (1 - Math.min(1, Math.max(0, used)))
  const t = useT()
  const label =
    percent === null ? t('models.usage.noneReported') : t('models.usage.percentUsed', { percent })
  return (
    <span className="models-ring" role="img" aria-label={label}>
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <circle className="models-ring-track" cx="10" cy="10" r={RING_RADIUS} />
        <circle
          className="models-ring-value"
          cx="10"
          cy="10"
          r={RING_RADIUS}
          strokeDasharray={RING_CIRC}
          strokeDashoffset={offset}
        />
      </svg>
    </span>
  )
}

function UsageList({ group, title }: { group: SubscriptionAccountGroup; title: string }) {
  const t = useT()
  const [now] = useState(() => Date.now())
  const windows = group.devices.flatMap((device) => device.usageWindows)
  return (
    <ul className="models-usage" aria-label={t('models.usage.listFor', { name: title })}>
      {windows.length === 0 ? <li>{t('models.usage.noneYet')}</li> : null}
      {windows.map((window) => (
        <li key={`${window.id}:${String(window.resetsAt ?? 0)}`}>
          {window.label} {formatUsageWindow(window.usedPercent, window.resetsAt, now)}
        </li>
      ))}
    </ul>
  )
}

function RowMenu({
  group,
  title,
  api,
  onUsage,
}: {
  group: SubscriptionAccountGroup
  title: string
  api: SubscriptionsApi
  onUsage(): void
}) {
  const t = useT()
  const container = usePortalContainer()
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="icon-button"
        data-size="sm"
        aria-label={t('models.providers.actions', { name: title })}
      >
        <Icon name="more" size={16} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          <DropdownMenu.Item
            className="menu-item"
            disabled={!canSignInAgain(group)}
            onSelect={() => {
              const target = signInTarget(group)
              if (target) void api.signIn(deviceActionInput(target))
            }}
          >
            {t('models.signInAgain')}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="menu-item"
            disabled={!canSignOut(group)}
            onSelect={() => void signOutGroup(api, group)}
          >
            {t('models.signOut')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={onUsage}>
            {t('models.usage')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => void removeGroup(api, group)}>
            {t('common.remove')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function SignInStrip({ device, api }: { device: SubscriptionDeviceState; api: SubscriptionsApi }) {
  const t = useT()
  const view = signInRowView(device.signIn?.phase ?? null)
  const input = deviceActionInput(device)
  const [code, setCode] = useState('')
  return (
    <div className="models-signin">
      <span>{view.text}</span>
      {view.url ? (
        <a className="link-button" href={view.url} target="_blank" rel="noreferrer">
          {t('models.openPage')}
        </a>
      ) : null}
      {view.code ? <span>{view.code}</span> : null}
      {view.panel === 'code' ? (
        <form
          className="models-signin-form"
          onSubmit={(event) => {
            event.preventDefault()
            void api.submitCode({ ...input, code })
          }}
        >
          <input
            aria-label={t('models.signInCodeFor', { device: device.deviceName })}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit">{t('common.continue')}</button>
        </form>
      ) : null}
      <button type="button" onClick={() => void api.cancel(input)}>
        {t('common.cancel')}
      </button>
    </div>
  )
}

function ConnectPanel({
  snapshot,
  api,
  onOpenConnection,
  onClose,
}: {
  snapshot: SubscriptionsSnapshot
  api: SubscriptionsApi
  onOpenConnection?(): void
  onClose(): void
}) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<ConnectItem | 'custom' | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [error, setError] = useState<string | typeof NEED_SERVER | null>(null)
  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  const items = filterConnectItems(CONNECT_ITEMS, query)
  const subscriptions = items.filter((item) => item.group === 'subscription')
  const keys = items.filter((item) => item.group === 'api')
  const needsBaseUrl = form === 'custom' || (form !== null && form.needsBaseUrl)

  async function pick(item: ConnectItem) {
    setError(null)
    if (item.kind === 'api-key') {
      setForm(item)
      setApiKey('')
      setBaseUrl('')
      return
    }
    const server = connectedServer(snapshot)
    if (!server) {
      setError(NEED_SERVER)
      return
    }
    const existing = snapshot.accounts.find((group) => sameConnectProvider(group, item))
    const idle = existing?.devices.find(
      (device) =>
        device.status !== 'signed-in' &&
        device.status !== 'ok' &&
        device.status !== 'usage-limit-reached',
    )
    if (idle) {
      const signed = await api.signIn(deviceActionInput(idle))
      if (!signed.ok) setError(signed.error)
      return
    }
    const provider = item.kind === 'chatgpt' ? 'chatgpt' : (item.engine ?? 'account')
    const id = nextAccountId(provider, takenAccountIds(snapshot.entries))
    const label = derivedAccountLabel(provider)
    if (item.kind === 'chatgpt') {
      const added = await api.add({ serverId: server.serverId, kind: 'chatgpt', id, label })
      if (!added.ok) setError(added.error)
      return
    }
    if (!item.engine) return
    const added = await api.add({
      serverId: server.serverId,
      kind: 'subscription',
      id,
      label,
      engine: item.engine,
    })
    if (!added.ok) {
      setError(added.error)
      return
    }
    const signed = await api.signIn({
      serverId: server.serverId,
      accountId: id,
      ...(isAgentStorageEngine(item.engine) ? { engine: item.engine } : {}),
    })
    if (!signed.ok) setError(signed.error)
  }

  async function saveKey() {
    const server = connectedServer(snapshot)
    if (!server) {
      setError(NEED_SERVER)
      return
    }
    const provider = form === 'custom' ? 'openai-compatible' : form?.provider
    if (!provider) return
    const key = apiKey.trim()
    if (!key) {
      setError(t('models.connect.enterApiKey'))
      return
    }
    const url = baseUrl.trim()
    if (needsBaseUrl && !url) {
      setError(t('models.connect.enterBaseUrl'))
      return
    }
    const added = await api.add({
      serverId: server.serverId,
      kind: 'api-key',
      id: nextAccountId(provider, takenAccountIds(snapshot.entries)),
      label: derivedAccountLabel(provider),
      provider,
      apiKey: key,
      ...(needsBaseUrl ? { baseUrl: url } : {}),
    })
    setApiKey('')
    if (!added.ok) {
      setError(added.error)
      return
    }
    setBaseUrl('')
    setForm(null)
    onClose()
  }

  return (
    <div
      ref={panelRef}
      className="models-connect"
      role="dialog"
      aria-label={t('models.connect.dialog')}
    >
      <input
        aria-label={t('models.connect.search')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose()
        }}
      />
      <div className="models-connect-list">
        <ConnectGroup
          label={t('models.kind.subscription')}
          items={subscriptions}
          onPick={(item) => void pick(item)}
        />
        <ConnectGroup label="API" items={keys} onPick={(item) => void pick(item)} />
      </div>
      <button
        type="button"
        className="models-custom"
        onClick={() => {
          setForm('custom')
          setApiKey('')
          setBaseUrl('')
          setError(null)
        }}
      >
        {t('models.connect.custom')}
      </button>
      {form ? (
        <form
          className="models-key-form"
          onSubmit={(event) => {
            event.preventDefault()
            void saveKey()
          }}
        >
          {needsBaseUrl ? (
            <input
              aria-label={t('models.baseUrl')}
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
          ) : null}
          <input
            aria-label={t('models.kind.apiKey')}
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
          <button type="submit">{t('common.save')}</button>
        </form>
      ) : null}
      {error ? (
        <p className="models-form-error">
          {error === NEED_SERVER ? t('models.connect.needServer') : error}
        </p>
      ) : null}
      {error === NEED_SERVER && onOpenConnection ? (
        <button type="button" onClick={onOpenConnection}>
          {t('models.openConnectionSettings')}
        </button>
      ) : null}
    </div>
  )
}

function ConnectGroup({
  label,
  items,
  onPick,
}: {
  label: string
  items: readonly ConnectItem[]
  onPick(item: ConnectItem): void
}) {
  if (items.length === 0) return null
  return (
    <div>
      <div className="menu-group-label models-connect-group">{label}</div>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="models-connect-item"
          onClick={() => onPick(item)}
        >
          <ProviderMark id={providerMarkId(item.provider ?? item.engine ?? item.id)} />{' '}
          {shortProviderName(item.provider ?? item.engine ?? item.id)}
        </button>
      ))}
    </div>
  )
}

async function signOutGroup(
  api: SubscriptionsApi,
  group: SubscriptionAccountGroup,
): Promise<SubscriptionActionResult> {
  let last: SubscriptionActionResult = { ok: true }
  for (const device of group.devices) {
    last = await api.signOut(deviceActionInput(device))
    if (!last.ok) return last
  }
  return last
}

async function removeGroup(
  api: SubscriptionsApi,
  group: SubscriptionAccountGroup,
): Promise<SubscriptionActionResult> {
  let last: SubscriptionActionResult = { ok: true }
  for (const device of group.devices) {
    last = await api.signOut(deviceActionInput(device, 'remove'))
    if (!last.ok) return last
  }
  return last
}
