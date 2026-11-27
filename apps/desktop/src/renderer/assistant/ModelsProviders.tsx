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
  idlePlanDevice,
  nextAccountId,
  planStepReady,
  providerCards,
  rowMeter,
  shortProviderName,
  signInTarget,
  takenAccountIds,
  type ConnectItem,
  type PlanAccountRow,
  type RowMeter,
} from '../../shared/provider-rows'
import {
  isAgentStorageEngine,
  signInRowView,
  type SubscriptionEngine,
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

  const cards = providerCards(snapshot.accounts)
  const toggleUsage = (key: string) => setUsageKey((current) => (current === key ? null : key))
  return (
    <section className="settings-group" aria-label={t('models.providers.title')}>
      <h4 className="settings-group-title">{t('models.providers.title')}</h4>
      <div className="settings-card models-providers">
        {loading ? <p className="models-status">{t('models.providers.loading')}</p> : null}
        {!loading && snapshot.accounts.length === 0 ? (
          <p className="models-status">{t('models.providers.empty')}</p>
        ) : null}
        <ul>
          {cards.map((card) =>
            card.kind === 'chatgpt' ? (
              <ChatGptCard
                key={card.key}
                chats={card.chats}
                workers={card.workers}
                snapshot={snapshot}
                fresh={!loading}
                usageKey={usageKey}
                api={subscriptions}
                onToggleUsage={toggleUsage}
              />
            ) : (
              <ProviderRow
                key={card.group.key}
                group={card.group}
                title={card.name.title}
                kindLine={card.name.kindLine}
                providerKey={card.name.providerKey}
                fresh={!loading}
                usageOpen={usageKey === card.group.key}
                api={subscriptions}
                onToggleUsage={() => toggleUsage(card.group.key)}
              />
            ),
          )}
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
  menuTitle,
  nested = false,
}: {
  group: SubscriptionAccountGroup
  title: string
  kindLine: string
  providerKey: string
  fresh: boolean
  usageOpen: boolean
  api: SubscriptionsApi
  onToggleUsage(): void
  menuTitle?: string
  nested?: boolean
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
    <li
      className={nested ? 'models-row models-plan-account' : 'models-row'}
      data-provider={providerKey}
      data-meter={meter.kind}
    >
      {nested ? <span /> : <ProviderMark id={providerMarkId(providerKey.replace(/^api:/, ''))} />}
      <div>
        <div className="models-name">{title}</div>
        <div className="models-kind">{kindLine}</div>
      </div>
      <span className="models-meter">{shown !== null ? <UsageRing used={shown} /> : null}</span>
      <span className="models-status" title={label}>
        {label}
      </span>
      <RowMenu group={group} title={menuTitle ?? title} api={api} onUsage={onToggleUsage} />
      {usageOpen ? <UsageList group={group} title={menuTitle ?? title} /> : null}
      {pending ? <SignInStrip device={pending} api={api} /> : null}
    </li>
  )
}

function ChatGptCard({
  chats,
  workers,
  snapshot,
  fresh,
  usageKey,
  api,
  onToggleUsage,
}: {
  chats: readonly PlanAccountRow[]
  workers: readonly PlanAccountRow[]
  snapshot: SubscriptionsSnapshot
  fresh: boolean
  usageKey: string | null
  api: SubscriptionsApi
  onToggleUsage(key: string): void
}) {
  const t = useT()
  const [error, setError] = useState<string | typeof NEED_SERVER | null>(null)
  const [pending, setPending] = useState<'chats' | 'workers' | null>(null)
  const chatsReady = planStepReady(chats)
  const workersReady = planStepReady(workers)
  const busy =
    pending !== null ||
    [...chats, ...workers].some((row) => row.group.devices.some((device) => device.signingIn))
  const run = async (step: 'chats' | 'workers', work: () => Promise<StartResult>) => {
    setError(null)
    setPending(step)
    try {
      const result = await work()
      if (!result.ok) setError(result.error)
    } finally {
      setPending(null)
    }
  }
  const accounts = (rows: readonly PlanAccountRow[], providerKey: string) =>
    rows.length === 0 ? (
      <p className="models-kind models-plan-empty">{t('models.plan.notSignedIn')}</p>
    ) : (
      <ul className="models-plan-accounts">
        {rows.map((row) => (
          <ProviderRow
            key={row.group.key}
            nested
            group={row.group}
            title={row.title}
            menuTitle={row.menuTitle}
            kindLine={row.detail}
            providerKey={providerKey}
            fresh={fresh}
            usageOpen={usageKey === row.group.key}
            api={api}
            onToggleUsage={() => onToggleUsage(row.group.key)}
          />
        ))}
      </ul>
    )
  return (
    <li className="models-row models-plan" data-provider="chatgpt">
      <ProviderMark id={providerMarkId('chatgpt')} />
      <div>
        <div className="models-name">ChatGPT</div>
        <div className="models-kind">{t('models.kind.chatgptSubscription')}</div>
      </div>
      <p className="models-plan-lede">{t('models.plan.lede')}</p>
      <ol className="models-plan-steps">
        <li className="models-plan-step" data-step="chats" data-ready={chatsReady}>
          <div className="models-plan-step-head">
            <span className="models-plan-step-number" aria-hidden="true">
              1
            </span>
            <div className="models-plan-step-text">
              <div className="models-name">{t('models.plan.chats')}</div>
              <div className="models-kind">{t('models.plan.chatsDetail')}</div>
            </div>
            {chatsReady ? null : (
              <button
                type="button"
                className="text-button models-plan-action"
                data-variant="primary"
                disabled={busy}
                onClick={() => void run('chats', () => startChatGpt(snapshot, api))}
              >
                {pending === 'chats'
                  ? t('models.status.signingIn')
                  : t('models.subs.signInChatgpt')}
              </button>
            )}
          </div>
          {accounts(chats, 'chatgpt')}
        </li>
        <li className="models-plan-step" data-step="workers" data-ready={workersReady}>
          <div className="models-plan-step-head">
            <span className="models-plan-step-number" aria-hidden="true">
              2
            </span>
            <div className="models-plan-step-text">
              <div className="models-name">{t('models.plan.workers')}</div>
              <div className="models-kind">
                {t('models.plan.workersDetail')}
                {workersReady ? null : ` ${t('models.plan.optional')}`}
              </div>
            </div>
            {workersReady ? null : (
              <button
                type="button"
                className="text-button models-plan-action"
                disabled={busy}
                onClick={() => void run('workers', () => startEngine(snapshot, api, 'codex'))}
              >
                {pending === 'workers'
                  ? t('models.status.signingIn')
                  : t('models.plan.signInWorkers')}
              </button>
            )}
          </div>
          {accounts(workers, 'codex')}
        </li>
      </ol>
      {error ? (
        <p className="models-form-error models-plan-error">
          {error === NEED_SERVER ? t('models.connect.needServer') : error}
        </p>
      ) : null}
    </li>
  )
}

type StartResult = { ok: true } | { ok: false; error: string | typeof NEED_SERVER }

async function startChatGpt(
  snapshot: SubscriptionsSnapshot,
  api: SubscriptionsApi,
): Promise<StartResult> {
  const server = connectedServer(snapshot)
  if (!server) return { ok: false, error: NEED_SERVER }
  const idle = idlePlanDevice(snapshot, (group) => group.kind === 'chatgpt')
  if (idle) {
    const signed = await api.signIn(deviceActionInput(idle))
    return signed.ok ? { ok: true } : { ok: false, error: signed.error }
  }
  const id = nextAccountId('chatgpt', takenAccountIds(snapshot.entries))
  const added = await api.add({
    serverId: server.serverId,
    kind: 'chatgpt',
    id,
    label: derivedAccountLabel('chatgpt'),
  })
  return added.ok ? { ok: true } : { ok: false, error: added.error }
}

async function startEngine(
  snapshot: SubscriptionsSnapshot,
  api: SubscriptionsApi,
  engine: SubscriptionEngine,
): Promise<StartResult> {
  const server = connectedServer(snapshot)
  if (!server) return { ok: false, error: NEED_SERVER }
  const idle = idlePlanDevice(
    snapshot,
    (group) => group.kind === 'subscription' && group.provider === engine,
  )
  if (idle) {
    const signed = await api.signIn(deviceActionInput(idle))
    return signed.ok ? { ok: true } : { ok: false, error: signed.error }
  }
  const id = nextAccountId(engine, takenAccountIds(snapshot.entries))
  const added = await api.add({
    serverId: server.serverId,
    kind: 'subscription',
    id,
    label: derivedAccountLabel(engine),
    engine,
  })
  if (!added.ok) return { ok: false, error: added.error }
  const signed = await api.signIn({
    serverId: server.serverId,
    accountId: id,
    ...(isAgentStorageEngine(engine) ? { engine } : {}),
  })
  return signed.ok ? { ok: true } : { ok: false, error: signed.error }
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
    const engine = item.engine
    if (item.kind !== 'chatgpt' && !engine) return
    const result =
      item.kind === 'chatgpt' || !engine
        ? await startChatGpt(snapshot, api)
        : await startEngine(snapshot, api, engine)
    if (!result.ok) setError(result.error)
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
