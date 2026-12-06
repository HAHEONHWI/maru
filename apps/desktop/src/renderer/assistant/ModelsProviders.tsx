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
  shownInModels,
  shortProviderName,
  signInTarget,
  takenAccountIds,
  usageWindowsForGroup,
  type ConnectItem,
  type RowMeter,
} from '../../shared/provider-rows'
import {
  actionErrorText,
  isAgentStorageEngine,
  ACCOUNT_LABEL_MAX,
  noticeText,
  type SignInNotice,
  type SubscriptionAccountGroup,
  type SubscriptionActionResult,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import { forgetUsageRing, usageRingFor } from '../../shared/usage-ring-cache'
import { reloadUsageFeed, useUsageFeed } from '../usage/feed'
import { useT } from '../i18n'
import { useAssistant, usePortalContainer } from './context'
import { formatUsageWindow } from './format'
import { Icon } from './icons'
import './models-page.css'
import { providerMarkId } from './provider-mark-paths'
import { ProviderMark } from './provider-marks'
import { SignInStrip } from './SignInStrip'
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

  const groups = snapshot.accounts.filter(shownInModels)
  const names = providerRowNames(groups)
  const failed = unlistedChatGptFailures(snapshot)
  return (
    <section className="settings-group" aria-label={t('models.providers.title')}>
      <h4 className="settings-group-title">{t('models.providers.title')}</h4>
      <div className="settings-card models-providers">
        {loading ? <p className="settings-empty">{t('models.providers.loading')}</p> : null}
        {!loading && groups.length === 0 && failed.length === 0 ? (
          <p className="settings-empty">{t('models.providers.empty')}</p>
        ) : null}
        <ul>
          {groups.map((group, index) => {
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
          {failed.map((notice) => (
            <ChatGptFailureRow
              key={`${notice.serverId}:${notice.accountId}`}
              notice={notice}
              api={subscriptions}
            />
          ))}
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
  const [renaming, setRenaming] = useState(false)
  const pending = group.devices.find((device) => device.signingIn)
  const meter: RowMeter = pending
    ? { kind: 'status', text: t('models.status.signingIn') }
    : rowMeter(group)
  const fraction =
    meter.kind === 'ring' && !meter.empty ? usageRingFor(group.key, meter.used, fresh) : null
  const shown = fraction !== null && fraction > 0 ? fraction : null
  const label = meterLabel(group.statusLabel, meter, shown)
  const failure = pending
    ? undefined
    : group.devices.find((device) => device.notice?.tone === 'error')?.notice
  return (
    <li className="models-row" data-provider={providerKey} data-meter={meter.kind}>
      <ProviderMark id={providerMarkId(providerKey.replace(/^api:/, ''))} />
      <div>
        <div className="models-name">{title}</div>
        <div className="models-kind" title={kindLine}>
          {kindLine}
        </div>
      </div>
      <span className="models-meter">{shown !== null ? <UsageRing used={shown} /> : null}</span>
      <span className="models-status" title={label}>
        {label}
      </span>
      <RowMenu
        group={group}
        title={title}
        api={api}
        onUsage={onToggleUsage}
        onRename={() => setRenaming(true)}
      />
      {renaming ? (
        <RenameStrip group={group} title={title} api={api} onClose={() => setRenaming(false)} />
      ) : null}
      {usageOpen ? <UsageList group={group} title={title} /> : null}
      {pending ? <SignInStrip device={pending} api={api} /> : null}
      {failure ? (
        <p className="models-notice" role="alert">
          {failure.text}
        </p>
      ) : null}
    </li>
  )
}

function unlistedChatGptFailures(snapshot: SubscriptionsSnapshot): SignInNotice[] {
  return snapshot.notices.filter(
    (notice) =>
      notice.tone === 'error' &&
      notice.reason !== undefined &&
      notice.reason !== 'cancelled' &&
      !snapshot.signingIn.some(
        (entry) => entry.serverId === notice.serverId && entry.accountId === notice.accountId,
      ) &&
      !snapshot.entries.some(
        (entry) => entry.serverId === notice.serverId && entry.account.id === notice.accountId,
      ),
  )
}

function ChatGptFailureRow({ notice, api }: { notice: SignInNotice; api: SubscriptionsApi }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  return (
    <li className="models-row" data-provider="chatgpt" data-meter="failed">
      <ProviderMark id={providerMarkId('chatgpt')} />
      <div>
        <div className="models-name">{t('models.chatgpt.failed.title')}</div>
        <div className="models-kind">{t('models.kind.chatgptSubscription')}</div>
      </div>
      <span className="models-meter" />
      <span className="models-status" />
      <button
        type="button"
        className="text-button"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void api
            .add({
              serverId: notice.serverId,
              kind: 'chatgpt',
              id: notice.accountId,
              label: derivedAccountLabel('chatgpt'),
            })
            .finally(() => setBusy(false))
        }}
      >
        {t('models.signInAgain')}
      </button>
      <p className="models-notice" role="alert">
        {noticeText(notice)}
      </p>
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
  const usageFeed = useUsageFeed()
  const windows = usageWindowsForGroup(group, usageFeed, now)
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

function renameTargets(group: SubscriptionAccountGroup) {
  return group.devices.filter((device) => !isAgentStorageEngine(device.engine))
}

function RenameStrip({
  group,
  title,
  api,
  onClose,
}: {
  group: SubscriptionAccountGroup
  title: string
  api: SubscriptionsApi
  onClose(): void
}) {
  const t = useT()
  const [draft, setDraft] = useState(group.label)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.select()
  }, [])
  const save = async () => {
    const label = draft.trim()
    if (label === '') return
    setSaving(true)
    setError(null)
    for (const device of renameTargets(group)) {
      const result = await api.rename({ ...deviceActionInput(device), label })
      if (!result.ok) {
        setSaving(false)
        setError(result.error)
        return
      }
    }
    setSaving(false)
    onClose()
  }
  return (
    <div className="models-signin models-rename">
      <form
        className="models-signin-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <input
          ref={inputRef}
          aria-label={t('models.subs.renameNamed', { name: title })}
          autoComplete="off"
          spellCheck={false}
          maxLength={ACCOUNT_LABEL_MAX}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="button" className="text-button" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          className="text-button"
          data-variant="primary"
          disabled={saving || draft.trim() === ''}
        >
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </form>
      {error ? (
        <p className="models-notice" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function RowMenu({
  group,
  title,
  api,
  onUsage,
  onRename,
}: {
  group: SubscriptionAccountGroup
  title: string
  api: SubscriptionsApi
  onUsage(): void
  onRename(): void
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
          <DropdownMenu.Item
            className="menu-item"
            disabled={renameTargets(group).length === 0}
            onSelect={onRename}
          >
            {t('common.rename')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => void removeGroup(api, group)}>
            {t('common.remove')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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

  function showFailure(result: Extract<SubscriptionActionResult, { ok: false }>) {
    if (result.reason !== undefined && result.reason !== 'cancelled') {
      onClose()
      return
    }
    setError(actionErrorText(result))
  }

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
      if (!signed.ok) showFailure(signed)
      return
    }
    const provider = item.kind === 'chatgpt' ? 'chatgpt' : (item.engine ?? 'account')
    const id = nextAccountId(provider, takenAccountIds(snapshot.entries))
    const label = derivedAccountLabel(provider)
    if (item.kind === 'chatgpt') {
      const added = await api.add({ serverId: server.serverId, kind: 'chatgpt', id, label })
      if (!added.ok) showFailure(added)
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
  forgetUsageRing(group.key)
  let last: SubscriptionActionResult = { ok: true }
  for (const device of group.devices) {
    last = await api.signOut(deviceActionInput(device))
    if (!last.ok) break
  }
  reloadUsageFeed()
  return last
}

async function removeGroup(
  api: SubscriptionsApi,
  group: SubscriptionAccountGroup,
): Promise<SubscriptionActionResult> {
  forgetUsageRing(group.key)
  let last: SubscriptionActionResult = { ok: true }
  for (const device of group.devices) {
    last = await api.signOut(deviceActionInput(device, 'remove'))
    if (!last.ok) break
  }
  reloadUsageFeed()
  return last
}
