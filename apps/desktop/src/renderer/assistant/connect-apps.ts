import type {
  ServerCatalogPlugin,
  ServerConnector,
  ServerConnectorAuth,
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

export type AppStore = {
  heading: string
  apps: readonly ServerCatalogPlugin[]
  thisMac: readonly ServerCatalogPlugin[]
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
  const mac = thisMacPlugins(plugins, connectors)
    .filter((plugin) => pluginMatchesQuery(plugin, query))
    .sort(byTitle)
  if (chip === 'this-mac') return { heading: 'This Mac', apps: [], thisMac: mac }
  const searching = query.trim().length > 0
  if (searching) {
    const apps = plugins
      .filter(
        (plugin) =>
          pluginMatchesQuery(plugin, query) && (chip === 'all' || plugin.category === chip),
      )
      .sort(byTitle)
    return { heading: 'Results', apps, thisMac: [] }
  }
  if (chip === 'all') {
    const apps = plugins
      .filter((plugin) => plugin.recommended && plugin.category !== 'this-mac')
      .sort(byTitle)
    return { heading: 'Recommended for you', apps, thisMac: mac }
  }
  const apps = plugins.filter((plugin) => plugin.category === chip).sort(byTitle)
  return { heading: categoryLabel(chip), apps, thisMac: [] }
}

export type IncludedItem = {
  readonly key: string
  readonly title: string
  readonly icon: string
}

/** One row per connector or skill. The same name in another case is one row, and the connector title wins. */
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
  for (const connector of plugin.connectors) add(connector.title, connector.id)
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
