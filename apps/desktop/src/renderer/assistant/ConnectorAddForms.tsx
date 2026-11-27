import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  isSlug,
  type ServerCatalogPlugin,
  type ServerConnector,
  type ServerConnectorAuth,
  type ServerConnectorsApi,
  type ServerCustomConnector,
} from '../../shared/server-connectors'
import { useT, type MessageKey } from '../i18n'
import { StatusLine } from './connectorStatus'
import { resultNotice, type Notice } from './connectorView'

const AUTHS: { id: Exclude<ServerConnectorAuth, 'local'>; label: MessageKey }[] = [
  { id: 'oauth', label: 'connectors.auth.oauth' },
  { id: 'key', label: 'connectors.auth.key' },
  { id: 'none', label: 'connectors.auth.none' },
]

function splitCommand(line: string): string[] {
  return (
    line.match(/"[^"]*"|'[^']*'|\S+/g)?.map((part) => part.replace(/^(["'])(.*)\1$/, '$2')) ?? []
  )
}

function Catalog({
  api,
  disabled,
  refresh,
  installed,
}: {
  api: ServerConnectorsApi
  disabled: boolean
  refresh: number
  installed: readonly ServerConnector[]
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [plugins, setPlugins] = useState<readonly ServerCatalogPlugin[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const searchId = useId()
  const installedPlugins = installed.map((connector) => connector.plugin).join(',')

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      void api.catalog(query).then((result) => {
        if (!live) return
        if (result.ok) {
          setPlugins(result.plugins)
          setError(null)
        } else setError(result.error)
      })
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [api, query, refresh, installedPlugins])

  const install = async (plugin: ServerCatalogPlugin) => {
    setBusy(plugin.id)
    setNotice({ tone: 'pending', text: t('connectors.installingName', { name: plugin.title }) })
    const result = await api.install(plugin.id)
    setBusy(null)
    setNotice(resultNotice(result))
  }

  let list
  if (error !== null)
    list = <StatusLine notice={{ tone: 'error', text: t('connectors.catalogFailed', { error }) }} />
  else if (plugins === null)
    list = <p className="settings-empty">{t('connectors.catalogLoading')}</p>
  else if (plugins.length === 0)
    list = (
      <p className="settings-empty">
        {query.trim()
          ? t('connectors.catalogNoMatch', { query: query.trim() })
          : t('connectors.catalogEmpty')}
      </p>
    )
  else
    list = (
      <ul className="connector-catalog" aria-label={t('connectors.catalog')}>
        {plugins.map((plugin) => (
          <li key={plugin.id} className="settings-row connector-catalog-item">
            <div className="settings-row-text">
              <span className="settings-row-label">{plugin.title}</span>
              <span className="settings-row-description">{plugin.summary}</span>
            </div>
            <div className="settings-row-control">
              {plugin.installed ? (
                <span className="devices-badge">{t('connectors.installed')}</span>
              ) : (
                <button
                  type="button"
                  className="text-button"
                  aria-label={t('connectors.installFor', { name: plugin.title })}
                  disabled={disabled || busy !== null}
                  onClick={() => void install(plugin)}
                >
                  {busy === plugin.id ? t('connectors.installing') : t('connectors.install')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    )

  return (
    <section className="settings-group" aria-labelledby={`${searchId}-title`}>
      <h4 className="settings-group-title" id={`${searchId}-title`}>
        {t('connectors.catalog')}
      </h4>
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={searchId}>
              {t('common.search')}
            </label>
            <span className="settings-row-description">{t('connectors.catalogHint')}</span>
          </div>
          <div className="settings-row-control">
            <input
              id={searchId}
              className="text-input"
              type="search"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('connectors.catalogPlaceholder')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
        {list}
        {notice && <StatusLine notice={notice} />}
      </div>
    </section>
  )
}

function CustomConnector({ api, disabled }: { api: ServerConnectorsApi; disabled: boolean }) {
  const t = useT()
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [transport, setTransport] = useState<'http' | 'stdio'>('http')
  const [address, setAddress] = useState('')
  const [auth, setAuth] = useState<Exclude<ServerConnectorAuth, 'local'>>('oauth')
  const [header, setHeader] = useState('Authorization')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const ids = { id: useId(), title: useId(), address: useId(), header: useId() }
  const idOk = isSlug(id)
  const urlOk =
    transport === 'stdio' ||
    /^https:\/\/\S+$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?\S*$/.test(address.trim())
  const ready =
    idOk &&
    title.trim() !== '' &&
    address.trim() !== '' &&
    urlOk &&
    (auth !== 'key' || header.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const parts = splitCommand(address.trim())
    const input: ServerCustomConnector = {
      id,
      title: title.trim(),
      auth,
      target:
        transport === 'http'
          ? { transport: 'http', url: address.trim() }
          : { transport: 'stdio', command: parts[0] ?? '', args: parts.slice(1) },
      keyFields:
        auth === 'key'
          ? [
              {
                id: 'key',
                label: 'Key',
                where: transport === 'http' ? 'header' : 'env',
                name: header.trim(),
                secret: true,
              },
            ]
          : [],
    }
    setBusy(true)
    const result = await api.add(input)
    setBusy(false)
    setNotice(resultNotice(result))
    if (result.ok) {
      setId('')
      setTitle('')
      setAddress('')
    }
  }

  return (
    <section className="settings-group" aria-labelledby={`${ids.id}-title`}>
      <h4 className="settings-group-title" id={`${ids.id}-title`}>
        {t('connectors.custom.title')}
      </h4>
      <form className="settings-card" onSubmit={(event) => void submit(event)}>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={ids.title}>
              {t('connectors.custom.name')}
            </label>
            <span className="settings-row-description">{t('connectors.custom.nameHint')}</span>
          </div>
          <div className="settings-row-control">
            <input
              id={ids.title}
              className="text-input"
              autoComplete="off"
              maxLength={200}
              placeholder={t('connectors.custom.namePlaceholder')}
              value={title}
              onChange={(event) => {
                const next = event.target.value
                if (id === '' || id === slugOf(title)) setId(slugOf(next))
                setTitle(next)
              }}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={ids.id}>
              {t('connectors.custom.id')}
            </label>
            <span className="settings-row-description">{t('connectors.custom.idHint')}</span>
          </div>
          <div className="settings-row-control">
            <input
              id={ids.id}
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              placeholder="wiki"
              value={id}
              aria-invalid={id !== '' && !idOk}
              onChange={(event) => setId(event.target.value.toLowerCase())}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">{t('connectors.custom.runsAs')}</span>
            <span className="settings-row-description">{t('connectors.custom.runsAsHint')}</span>
          </div>
          <div className="settings-row-control">
            <RadioGroup.Root
              className="segmented"
              aria-label={t('connectors.custom.runsAs')}
              orientation="horizontal"
              value={transport}
              onValueChange={(value) => {
                if (value === 'http' || value === 'stdio') setTransport(value)
              }}
            >
              <RadioGroup.Item value="http" className="segment">
                {t('connectors.custom.remoteUrl')}
              </RadioGroup.Item>
              <RadioGroup.Item value="stdio" className="segment">
                {t('connectors.custom.localCommand')}
              </RadioGroup.Item>
            </RadioGroup.Root>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor={ids.address}>
              {transport === 'http' ? t('connectors.custom.url') : t('connectors.custom.command')}
            </label>
            <span className="settings-row-description">
              {transport === 'http'
                ? t('connectors.custom.urlHint')
                : t('connectors.custom.commandHint')}
            </span>
          </div>
          <div className="settings-row-control">
            <input
              id={ids.address}
              className="text-input"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                transport === 'http' ? 'https://wiki.example.com/mcp' : 'npx wiki-mcp --stdio'
              }
              value={address}
              aria-invalid={address !== '' && !urlOk}
              onChange={(event) => setAddress(event.target.value)}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">{t('connectors.auth.oauth')}</span>
            <span className="settings-row-description">{t('connectors.custom.authHint')}</span>
          </div>
          <div className="settings-row-control">
            <RadioGroup.Root
              className="segmented"
              aria-label={t('connectors.auth.oauth')}
              orientation="horizontal"
              value={auth}
              onValueChange={(value) => {
                const next = AUTHS.find((item) => item.id === value)
                if (next) setAuth(next.id)
              }}
            >
              {AUTHS.map((item) => (
                <RadioGroup.Item key={item.id} value={item.id} className="segment">
                  {t(item.label)}
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </div>
        </div>
        {auth === 'key' && (
          <div className="settings-row">
            <div className="settings-row-text">
              <label className="settings-row-label" htmlFor={ids.header}>
                {transport === 'http' ? t('connectors.custom.header') : t('connectors.custom.env')}
              </label>
              <span className="settings-row-description">{t('connectors.custom.headerHint')}</span>
            </div>
            <div className="settings-row-control">
              <input
                id={ids.header}
                className="text-input"
                autoComplete="off"
                spellCheck={false}
                value={header}
                onChange={(event) => setHeader(event.target.value)}
              />
            </div>
          </div>
        )}
        <div className="inline-controls connector-form-actions">
          <button
            type="submit"
            className="text-button"
            data-variant="primary"
            disabled={disabled || busy || !ready}
          >
            {busy ? t('connectors.custom.adding') : t('connectors.custom.add')}
          </button>
        </div>
        {notice && <StatusLine notice={notice} />}
      </form>
    </section>
  )
}

function slugOf(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
}

export function ConnectorAddForms({
  api,
  disabled,
  refresh,
  installed,
}: {
  api: ServerConnectorsApi
  disabled: boolean
  refresh: number
  installed: readonly ServerConnector[]
}) {
  return (
    <>
      <Catalog api={api} disabled={disabled} refresh={refresh} installed={installed} />
      <CustomConnector api={api} disabled={disabled} />
    </>
  )
}
