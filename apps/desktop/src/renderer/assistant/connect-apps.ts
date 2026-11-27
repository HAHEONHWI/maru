import type {
  ServerCatalogPlugin,
  ServerConnection,
  ServerConnector,
  ServerConnectorAuth,
  ServerThisMac,
} from '../../shared/server-connectors'

export const CONNECT_APP_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'this-mac', label: 'This Mac' },
  { id: 'productivity', label: 'Productivity' },
  { id: 'communication', label: 'Communication' },
  { id: 'design-media', label: 'Design & media' },
  { id: 'developer', label: 'Developer tools' },
  { id: 'more', label: 'More' },
] as const

export type ConnectAppChip = (typeof CONNECT_APP_CHIPS)[number]['id']

export type AppSection = {
  heading: string
  apps: readonly ServerCatalogPlugin[]
}

/** `heading` names the view when it is empty. `sections` holds only sections that list an app. */
export type AppStore = {
  heading: string
  sections: readonly AppSection[]
}

const CATEGORY_LABEL: Record<ServerCatalogPlugin['category'], string> = {
  productivity: 'Productivity',
  communication: 'Communication',
  'design-media': 'Design & media',
  developer: 'Developer tools',
  more: 'More',
  'this-mac': 'This Mac',
}

export function categoryLabel(category: string): string {
  if (category in CATEGORY_LABEL) return CATEGORY_LABEL[category as ServerCatalogPlugin['category']]
  return 'More'
}

export function capabilityText(auth: ServerConnectorAuth): string {
  if (auth === 'oauth') return 'Sign in with the service'
  if (auth === 'key') return 'A key you paste'
  if (auth === 'local') return 'Stays on this computer'
  return 'No sign-in'
}

export function pluginMatchesQuery(plugin: ServerCatalogPlugin, query: string): boolean {
  const text = query.trim().toLowerCase()
  if (text.length === 0) return true
  const skills = plugin.skills.flatMap((skill) => [skill.name, skill.description])
  const connectors = plugin.connectors.map((connector) => connector.title)
  return [plugin.title, plugin.summary, plugin.description, ...skills, ...connectors]
    .join('\n')
    .toLowerCase()
    .includes(text)
}

export function isPluginConnected(
  plugin: ServerCatalogPlugin,
  connectors: readonly ServerConnector[],
): boolean {
  const ids = new Set(plugin.connectors.map((connector) => connector.id))
  return connectors.some(
    (connector) =>
      (connector.plugin === plugin.id || ids.has(connector.id)) &&
      connector.connections.some((item) => item.state === 'connected'),
  )
}

export function visibleApps(
  plugins: readonly ServerCatalogPlugin[],
  connectors: readonly ServerConnector[],
  chip: ConnectAppChip,
  query: string,
): AppStore {
  if (chip === 'this-mac') {
    const mac = thisMacPlugins(plugins, connectors)
    return single(
      'This Mac',
      mac.filter((plugin) => pluginMatchesQuery(plugin, query)),
    )
  }
  if (query.trim().length > 0) {
    const apps = plugins.filter(
      (plugin) => pluginMatchesQuery(plugin, query) && (chip === 'all' || plugin.category === chip),
    )
    return single('Results', apps)
  }
  if (chip === 'all') {
    const catalog = plugins.filter((plugin) => plugin.category !== 'this-mac')
    return store('All apps', [
      { heading: 'Recommended for you', apps: catalog.filter((plugin) => plugin.recommended) },
      { heading: 'All apps', apps: catalog.filter((plugin) => !plugin.recommended) },
      { heading: 'This Mac', apps: thisMacPlugins(plugins, connectors) },
    ])
  }
  return single(
    categoryLabel(chip),
    plugins.filter((plugin) => plugin.category === chip),
  )
}

function single(heading: string, apps: readonly ServerCatalogPlugin[]): AppStore {
  return store(heading, [{ heading, apps }])
}

function store(heading: string, sections: readonly AppSection[]): AppStore {
  return {
    heading,
    sections: sections
      .filter((section) => section.apps.length > 0)
      .map((section) => ({ ...section, apps: [...section.apps].sort(byTitle) })),
  }
}

export type IncludedItem = {
  readonly key: string
  readonly title: string
  readonly icon: string
}

/**
 * One row per connector or skill. The same name in another case is one row, and the connector title wins.
 * The This Mac connector is a way to connect the same app, not something more it includes.
 */
export function includedItems(plugin: ServerCatalogPlugin): readonly IncludedItem[] {
  const seen = new Set<string>()
  const items: IncludedItem[] = []
  const add = (title: string, icon: string) => {
    const label = title.trim()
    const key = label.toLowerCase()
    if (key.length === 0 || seen.has(key)) return
    seen.add(key)
    items.push({ key, title: label, icon })
  }
  for (const connector of plugin.connectors) {
    if (connector.id !== MAC_CONNECTOR) add(connector.title, connector.id)
  }
  for (const skill of plugin.skills) add(skillLabel(skill.name), skill.name)
  return items
}

function skillLabel(name: string): string {
  const trimmed = name.trim()
  if (/^[a-z0-9]+$/.test(trimmed)) return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  return trimmed
}

export function connectedApps(
  plugins: readonly ServerCatalogPlugin[],
  connectors: readonly ServerConnector[],
): ServerCatalogPlugin[] {
  const seen = new Set<string>()
  const found: ServerCatalogPlugin[] = []
  for (const connector of connectors) {
    if (!connector.connections.some((item) => item.state === 'connected')) continue
    const plugin = plugins.find(
      (item) =>
        item.id === connector.plugin || item.connectors.some((entry) => entry.id === connector.id),
    )
    const id = plugin?.id ?? connector.plugin ?? connector.id
    if (seen.has(id)) continue
    seen.add(id)
    found.push(plugin ?? localPlugin(connector))
  }
  return found.sort(byTitle)
}

function thisMacPlugins(
  plugins: readonly ServerCatalogPlugin[],
  connectors: readonly ServerConnector[],
): ServerCatalogPlugin[] {
  const listed = plugins.filter((plugin) => plugin.category === 'this-mac')
  const known = new Set(
    listed.flatMap((plugin) => [plugin.id, ...plugin.connectors.map((item) => item.id)]),
  )
  const extras: ServerCatalogPlugin[] = []
  for (const connector of connectors) {
    if (connector.auth !== 'local') continue
    if (known.has(connector.id) || (connector.plugin !== null && known.has(connector.plugin)))
      continue
    extras.push(localPlugin(connector))
    known.add(connector.id)
  }
  return [...listed, ...extras]
}

function localPlugin(connector: ServerConnector): ServerCatalogPlugin {
  const id = connector.plugin ?? connector.id
  return {
    id,
    title: connector.title,
    summary: connector.title,
    version: '1.0.0',
    installed: true,
    icon: id,
    category: 'this-mac',
    developer: '',
    website: '',
    description: connector.title,
    recommended: false,
    skills: [],
    connectors: [
      {
        id: connector.id,
        title: connector.title,
        auth: 'local',
        keyFields: connector.keyFields.map((field) => ({ ...field })),
      },
    ],
  }
}

function byTitle(left: ServerCatalogPlugin, right: ServerCatalogPlugin): number {
  return left.title < right.title ? -1 : left.title > right.title ? 1 : 0
}

/** The catalog connector that reaches iCloud through macOS on a Mac (spec 0049, This Mac). */
export const MAC_CONNECTOR = 'icloud-mac'

export type ConnectWay = 'mac' | 'password'

type CatalogConnector = ServerCatalogPlugin['connectors'][number]

/** The This Mac way of an app, offered only when this app runs on a Mac the server can reach. */
export function macConnector(
  plugin: ServerCatalogPlugin,
  thisMac: ServerThisMac | null,
): CatalogConnector | null {
  if (thisMac === null) return null
  return plugin.connectors.find((connector) => connector.id === MAC_CONNECTOR) ?? null
}

/** The connector an app connects with when This Mac is not the way. */
export function passwordConnector(plugin: ServerCatalogPlugin): CatalogConnector | null {
  return plugin.connectors.find((connector) => connector.id !== MAC_CONNECTOR) ?? null
}

/** A connection label from the Mac's name, so a second Mac is a second label. */
export function macLabel(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')
  return slug === '' ? 'this-mac' : slug
}

export function macConnection(
  connectors: readonly ServerConnector[],
  thisMac: ServerThisMac | null,
): ServerConnection | null {
  if (thisMac === null) return null
  const label = macLabel(thisMac.name)
  const connector = connectors.find((item) => item.id === MAC_CONNECTOR)
  return connector?.connections.find((item) => item.label === label) ?? null
}

export function wayConnected(
  plugin: ServerCatalogPlugin,
  connectors: readonly ServerConnector[],
  way: ConnectWay,
  thisMac: ServerThisMac | null,
): boolean {
  if (way === 'mac') return macConnection(connectors, thisMac)?.state === 'connected'
  const id = passwordConnector(plugin)?.id
  return connectors.some(
    (connector) =>
      connector.id === id && connector.connections.some((item) => item.state === 'connected'),
  )
}
