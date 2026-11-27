// @vitest-environment jsdom
import { generateKeyPairSync, sign } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import type { ServerConnectorsApi } from '../../shared/server-connectors'
import { maruServerAccountSource } from '../../main/server/accounts'
import { desktopConnectorSignIn } from '../../main/server/connector-signin'
import {
  createServerConnectorsService,
  type ConnectorSignIn,
  type ServerConnectorsService,
} from '../../main/server/connectors'
import { FakeOAuthProvider } from '../../main/server/fake-provider'
import {
  FakeMaruServer,
  testCatalogPlugin,
  testConnection,
  testConnector,
} from '../../main/server/fake-server'
import { createMaruServerService } from '../../main/server/service'
import { ConnectorsSettings } from './ConnectorsSettings'
import { AssistantContext } from './context'
import { SettingsModal } from './SettingsModal'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  cleanup()
  vi.unstubAllEnvs()
  for (const step of cleanups.splice(0).reverse()) await step()
})

function identity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: String(publicKey.export({ format: 'jwk' }).x),
    sign: (text: string) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url'),
  }
}

const NO_SIGN_IN: ConnectorSignIn = async () => {
  throw new Error('no sign-in in this test')
}

async function startServer() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  return server
}

async function openClient(
  server: FakeMaruServer,
  signIn: ConnectorSignIn = NO_SIGN_IN,
): Promise<ServerConnectorsService> {
  let text: string | null = null
  const connection = createMaruServerService({
    file: { read: () => text, write: (next) => (text = next) },
    identity: identity(),
    headers: () => undefined,
    fetch: (url, init) => fetch(url, init),
    deviceName: 'Maru (desktop)',
    log: () => undefined,
    client: { delay: () => 5 },
  })
  const connectors = createServerConnectorsService({
    source: maruServerAccountSource(connection),
    signIn,
  })
  cleanups.push(() => {
    connectors.stop()
    connection.stop()
  })
  const paired = await connection.pair({ url: server.url, code: server.issueCode() })
  expect(paired.ok).toBe(true)
  await vi.waitFor(() => expect(['ready', 'failed']).toContain(connectors.snapshot().state))
  return connectors
}

function apiOf(service: ServerConnectorsService): ServerConnectorsApi {
  return {
    snapshot: async () => service.snapshot(),
    catalog: (query) => service.catalog(query),
    install: (plugin) => service.install(plugin),
    add: (input) => service.add(input),
    update: (input) => service.update(input),
    remove: (id) => service.remove(id),
    connect: (input) => service.connect(input),
    cancel: async () => service.cancel(),
    updateConnection: (input) => service.updateConnection(input),
    signOut: (id) => service.signOut(id),
    test: (id) => service.test(id),
    thisMac: () => service.thisMac(),
    onChange: (listener) => service.onChange(listener),
  }
}

const OFF: ServerConnectorsApi = {
  snapshot: async () => ({ state: 'off' }),
  catalog: vi.fn(),
  install: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  connect: vi.fn(),
  cancel: vi.fn(),
  updateConnection: vi.fn(),
  signOut: vi.fn(),
  test: vi.fn(),
  thisMac: async () => null,
  onChange: () => () => undefined,
}

function environment(serverConnectors: ServerConnectorsApi | null) {
  return {
    store: createAssistantStore({
      snapshot: async () => ({
        index: { connection: { kind: 'idle' }, agents: [], sessions: [], routines: [] },
        runs: [],
        subagents: [],
      }),
      subscribe: () => () => undefined,
    } as unknown as AssistantApi),
    platform: 'linux',
    versions: null,
    hasApprovals: false,
    connection: null,
    memory: null,
    workers: null,
    workspaceLayout: null,
    serverConnectors,
  }
}

function openWindow(children: ReactNode, api: ServerConnectorsApi | null = null) {
  const host = document.createElement('div')
  document.body.append(host)
  render(
    <AssistantContext.Provider value={environment(api)}>
      <UiProvider container={host}>{children}</UiProvider>
    </AssistantContext.Provider>,
    { container: host },
  )
  return within(host)
}

async function renderSettings(server: FakeMaruServer, signIn?: ConnectorSignIn) {
  const api = apiOf(await openClient(server, signIn))
  const view = openWindow(<ConnectorsSettings api={api} />, api)
  await view.findByRole('heading', { name: 'Connectors' })
  return view
}

function card(view: ReturnType<typeof within>, title: string) {
  return within(view.getByRole('region', { name: title }))
}

function row(view: ReturnType<typeof within>, address: string) {
  return within(view.getByRole('group', { name: address }))
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element)
  })
}

describe('Settings → Connectors on Maru Server', () => {
  it('shows each connection state with its next step', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('notes', {
        title: 'Notes',
        connections: [
          testConnection('notes', 'work'),
          testConnection('notes', 'personal', { state: 'needs_auth', tools: [] }),
        ],
      }),
    )
    server.setConnector(
      testConnector('mail', {
        title: 'Mail',
        connections: [
          testConnection('mail', 'school', { state: 'needs_permission', detail: 'mail.send' }),
        ],
      }),
    )
    server.setConnector(
      testConnector('chat', {
        title: 'Team chat',
        connections: [
          testConnection('chat', 'work', {
            state: 'error',
            lastError: 'The server did not answer.',
          }),
        ],
      }),
    )
    server.setConnector(
      testConnector('design', {
        title: 'Design',
        connections: [testConnection('design', 'studio', { state: 'loading', tools: [] })],
      }),
    )
    server.setConnector(
      testConnector('wiki', {
        title: 'Team wiki',
        enabled: false,
        connections: [testConnection('wiki', 'work')],
      }),
    )
    server.setConnector(
      testConnector('tasks', {
        title: 'Tasks',
        connections: [
          testConnection('tasks', 'work', {
            detail:
              'Left out 1 tool the server sent: bad name: name must be letters, digits, _ and -',
          }),
        ],
      }),
    )
    server.setConnector(testConnector('files', { title: 'Files' }))
    const view = await renderSettings(server)

    const work = row(view, 'notes/work')
    expect(work.getByText('Connected')).toBeTruthy()
    expect(work.getByText(/^2 tools · checked/)).toBeTruthy()
    expect(work.getByText('Default')).toBeTruthy()
    expect(work.getByRole('button', { name: 'Test notes/work' })).toBeTruthy()

    const tasks = row(view, 'tasks/work')
    expect(tasks.getByText('Connected')).toBeTruthy()
    expect(
      tasks.getByText(
        /^2 tools · checked .* · Left out 1 tool the server sent: bad name: name must be/,
      ),
    ).toBeTruthy()

    const personal = row(view, 'notes/personal')
    expect(personal.getByText('Needs sign-in')).toBeTruthy()
    expect(personal.getByRole('button', { name: 'Sign in notes/personal' })).toBeTruthy()

    const school = row(view, 'mail/school')
    expect(school.getByText('Needs permission')).toBeTruthy()
    expect(school.getByText('Missing permission: mail.send')).toBeTruthy()
    expect(school.getByRole('button', { name: 'Sign in mail/school' })).toBeTruthy()

    const chat = row(view, 'chat/work')
    expect(chat.getByText('Error')).toBeTruthy()
    expect(chat.getByText('The server did not answer.')).toBeTruthy()
    expect(chat.getByRole('button', { name: 'Retry chat/work' })).toBeTruthy()

    const design = row(view, 'design/studio')
    expect(design.getByText('Connecting')).toBeTruthy()
    expect(design.getByText('Connecting and listing tools…')).toBeTruthy()

    const wiki = row(view, 'wiki/work')
    expect(wiki.getByText('Turned off')).toBeTruthy()
    expect(card(view, 'Team wiki').getByRole('switch', { name: 'Turn Team wiki on' })).toBeTruthy()

    expect(
      card(view, 'Files').getByText('No account yet. Add one so bots can use it.'),
    ).toBeTruthy()
  })

  it('shows two accounts of one connector and moves the default', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('notes', {
        title: 'Notes',
        connections: [testConnection('notes', 'work'), testConnection('notes', 'personal')],
      }),
    )
    const view = await renderSettings(server)
    expect(row(view, 'notes/work').queryByText('Default')).toBeTruthy()
    await click(
      row(view, 'notes/work').getByRole('button', { name: 'Show details for notes/work' }),
    )
    expect(row(view, 'notes/work').queryByRole('button', { name: /Make notes\/work/ })).toBeNull()
    await click(
      row(view, 'notes/personal').getByRole('button', { name: 'Show details for notes/personal' }),
    )

    await click(
      row(view, 'notes/personal').getByRole('button', { name: 'Make notes/personal the default' }),
    )

    expect(await view.findByText('notes/personal is the default.')).toBeTruthy()
    expect(row(view, 'notes/personal').getByText('Default')).toBeTruthy()
    expect(row(view, 'notes/work').queryByText('Default')).toBeNull()
    expect(server.connector('notes')?.defaultConnection).toBe('notes-personal')
  })

  it('retries a failing account and shows the result', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('chat', {
        title: 'Team chat',
        connections: [testConnection('chat', 'work', { state: 'error', lastError: 'timed out' })],
      }),
    )
    const view = await renderSettings(server)
    await click(row(view, 'chat/work').getByRole('button', { name: 'Retry chat/work' }))
    expect(await view.findByText('chat/work works · 2 tools.')).toBeTruthy()
    expect(row(view, 'chat/work').getByText('Connected')).toBeTruthy()
  })

  it('shows each Google mailbox and lets Add account leave the label blank', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('gmail', {
        title: 'Gmail',
        target: { transport: 'http', url: 'https://google.maru.chaeyn.com/mcp/gmail' },
        connections: [
          testConnection('gmail', 'primary', { account: 'home@example.com' }),
          testConnection('gmail', 'school', { account: 'school@example.com' }),
        ],
      }),
    )
    const view = await renderSettings(server)
    const gmail = card(view, 'Gmail')
    expect(gmail.getByText('home@example.com')).toBeTruthy()
    expect(gmail.getByText('school@example.com')).toBeTruthy()
    expect(gmail.getByRole('group', { name: 'gmail/primary home@example.com' })).toBeTruthy()
    expect(gmail.getByRole('group', { name: 'gmail/school school@example.com' })).toBeTruthy()
    await click(gmail.getByRole('button', { name: 'Add Gmail account' }))
    const label = gmail.getByLabelText('Add a Gmail account') as HTMLInputElement
    expect(label.value).toBe('')
    expect((gmail.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })

  it('shows no Google client guide while the Google MCP switch is off', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('drive-mcp', {
        title: 'Google Drive (Google MCP)',
        target: { transport: 'http', url: 'https://drivemcp.googleapis.com/mcp/v1self' },
        connections: [],
      }),
    )
    const view = await renderSettings(server, async () => ({ ok: false, reason: 'needs_client' }))
    const drive = card(view, 'Google Drive (Google MCP)')
    await click(drive.getByRole('button', { name: 'Add Google Drive (Google MCP) account' }))
    expect(drive.queryByText(/Choose Advanced, then Go to Maru/)).toBeNull()
    expect(drive.queryByRole('switch', { name: 'Use my own Google client' })).toBeNull()
    expect(drive.getByRole('switch', { name: 'Use my own app' })).toBeTruthy()
    await click(drive.getByRole('button', { name: 'Sign in' }))
    await vi.waitFor(() =>
      expect(
        drive.getByRole('switch', { name: 'Use my own app' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    expect(drive.queryByRole('region', { name: 'Your Google client' })).toBeNull()
    expect(
      drive.queryByText(
        'This build of Maru has no built-in Google client. Use your own Google client below.',
      ),
    ).toBeNull()
  })

  it('signs a Google account in with one click and keeps its own client as an advanced option', async () => {
    vi.stubEnv('MARU_GOOGLE_MCP', '1')
    const server = await startServer()
    server.setConnector(
      testConnector('drive-mcp', {
        title: 'Google Drive (Google MCP)',
        target: { transport: 'http', url: 'https://drivemcp.googleapis.com/mcp/v1self' },
        connections: [testConnection('drive-mcp', 'home', { account: 'home@example.com' })],
      }),
    )
    let builtIn = true
    const seen: { clientId?: string; clientSecret?: string; serverUrl: string }[] = []
    const view = await renderSettings(server, async (input) => {
      seen.push({
        serverUrl: input.serverUrl,
        ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
        ...(input.clientSecret === undefined ? {} : { clientSecret: input.clientSecret }),
      })
      if (input.clientId === undefined && !builtIn) return { ok: false, reason: 'needs_client' }
      return {
        ok: true,
        credential: {
          issuer: 'https://accounts.google.com',
          tokenEndpoint: 'https://oauth2.googleapis.com/token',
          clientId: input.clientId ?? 'maru-client.apps.googleusercontent.com',
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
          expiresAt: '2026-11-20T10:00:00.000Z',
          scopes: ['https://www.googleapis.com/auth/drive.readonly'],
          resource: input.serverUrl,
          account: builtIn ? 'school@example.com' : 'work@example.com',
        },
      }
    })
    const drive = card(view, 'Google Drive (Google MCP)')
    await click(drive.getByRole('button', { name: 'Add Google Drive (Google MCP) account' }))
    expect(drive.getByText(/Choose Advanced, then Go to Maru/)).toBeTruthy()
    expect(drive.queryByRole('region', { name: 'Your Google client' })).toBeNull()
    expect(drive.queryByLabelText('Client ID')).toBeNull()
    await click(drive.getByRole('button', { name: 'Sign in' }))
    await vi.waitFor(() =>
      expect(server.connectionAdds.at(-1)).toMatchObject({
        id: 'drive-mcp-school',
        label: 'school',
      }),
    )
    expect(seen).toEqual([{ serverUrl: 'https://drivemcp.googleapis.com/mcp/v1self' }])

    builtIn = false
    const again = card(view, 'Google Drive (Google MCP)')
    await click(await again.findByRole('button', { name: 'Add Google Drive (Google MCP) account' }))
    await click(again.getByRole('button', { name: 'Sign in' }))
    expect(
      await again.findByText(
        'This build of Maru has no built-in Google client. Use your own Google client below.',
      ),
    ).toBeTruthy()
    expect(again.getByRole('region', { name: 'Your Google client' })).toBeTruthy()
    const guide = again.getByRole('link', { name: 'Open Google Cloud console' })
    expect(guide.getAttribute('href')).toContain('isAgent=true')
    expect(
      again.getByRole('switch', { name: 'Use my own Google client' }).getAttribute('aria-checked'),
    ).toBe('true')
    const signIn = again.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement
    fireEvent.change(again.getByLabelText('Client ID'), {
      target: { value: 'test-client.apps.googleusercontent.com' },
    })
    expect(signIn.disabled).toBe(true)
    fireEvent.change(again.getByLabelText('Client secret'), { target: { value: 'test-secret' } })
    expect(signIn.disabled).toBe(false)
    await click(signIn)
    await vi.waitFor(() =>
      expect(server.connectionAdds.at(-1)).toMatchObject({ id: 'drive-mcp-work', label: 'work' }),
    )
    expect(seen.at(-1)).toEqual({
      serverUrl: 'https://drivemcp.googleapis.com/mcp/v1self',
      clientId: 'test-client.apps.googleusercontent.com',
      clientSecret: 'test-secret',
    })
  })

  it('adds a key account, saves notes, and shows the tools with effects', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('wiki', {
        title: 'Team wiki',
        auth: 'key',
        keyFields: [
          { id: 'key', label: 'API key', where: 'header', name: 'Authorization', secret: true },
        ],
      }),
    )
    const view = await renderSettings(server)
    const wiki = card(view, 'Team wiki')
    await click(wiki.getByRole('button', { name: 'Add Team wiki account' }))
    expect((wiki.getByLabelText('Add a Team wiki account') as HTMLInputElement).value).toBe(
      'default',
    )
    fireEvent.change(wiki.getByLabelText('Add a Team wiki account'), { target: { value: 'work' } })
    const save = wiki.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(wiki.getByLabelText('API key'), { target: { value: 'synthetic-key' } })
    await click(save)

    expect(await view.findByText('wiki/work works · 1 tool.')).toBeTruthy()
    expect(server.connectionAdds.at(-1)).toMatchObject({
      id: 'wiki-work',
      fields: [{ field: 'key', value: 'synthetic-key' }],
    })

    await click(row(view, 'wiki/work').getByRole('button', { name: 'Show details for wiki/work' }))
    const notes = row(view, 'wiki/work').getByLabelText('Notes for bots')
    fireEvent.change(notes, { target: { value: 'The team wiki.' } })
    await click(row(view, 'wiki/work').getByRole('button', { name: 'Save notes' }))
    await vi.waitFor(() =>
      expect(server.connector('wiki')?.connections[0]?.notes).toBe('The team wiki.'),
    )
    expect(row(view, 'wiki/work').getByText('search')).toBeTruthy()
    expect(row(view, 'wiki/work').queryByRole('button', { name: /Effect of/ })).toBeNull()
  })

  it('signs in with OAuth in this app against a fake provider', async () => {
    const provider = await FakeOAuthProvider.start({ registration: true })
    cleanups.push(() => provider.close())
    const server = await startServer()
    server.setConnector(
      testConnector('notes', {
        title: 'Notes',
        target: { transport: 'http', url: provider.origin },
        connections: [testConnection('notes', 'work', { state: 'needs_auth', tools: [] })],
      }),
    )
    const view = await renderSettings(
      server,
      desktopConnectorSignIn({ open: (url) => provider.browser(url), env: {}, timeoutMs: 5000 }),
    )
    await click(row(view, 'notes/work').getByRole('button', { name: 'Sign in notes/work' }))
    const form = card(view, 'Notes')
    expect(
      (form.getByRole('textbox', { name: 'Sign in notes/work' }) as HTMLInputElement).disabled,
    ).toBe(true)
    await click(form.getByRole('button', { name: 'Sign in' }))

    expect(await view.findByText('Signed in to notes/work.')).toBeTruthy()
    expect(row(view, 'notes/work').getByText('Connected')).toBeTruthy()
    expect(provider.counts).toEqual({ authorize: 1, register: 1, token: 1 })
    expect(server.connectionAdds.at(-1)?.oauth).toMatchObject({
      issuer: provider.origin,
      clientId: 'issued-client',
      accessToken: 'access-1',
    })
  })

  it('asks for the user’s own app when the provider needs one, then signs in with it', async () => {
    const provider = await FakeOAuthProvider.start()
    cleanups.push(() => provider.close())
    const server = await startServer()
    server.setConnector(
      testConnector('chat', {
        title: 'Team chat',
        target: { transport: 'http', url: provider.origin },
      }),
    )
    const view = await renderSettings(
      server,
      desktopConnectorSignIn({ open: (url) => provider.browser(url), env: {}, timeoutMs: 5000 }),
    )
    const chat = card(view, 'Team chat')
    await click(chat.getByRole('button', { name: 'Add Team chat account' }))
    fireEvent.change(chat.getByLabelText('Add a Team chat account'), { target: { value: 'work' } })
    await click(chat.getByRole('button', { name: 'Sign in' }))

    const alert = await chat.findByRole('alert')
    expect(alert.textContent).toContain('Team chat needs your own app.')
    expect(chat.getByRole('switch', { name: 'Use my own app' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    fireEvent.change(chat.getByLabelText('Client ID'), { target: { value: 'my-app' } })
    fireEvent.change(chat.getByLabelText('Client secret'), { target: { value: 'my-secret' } })
    await click(chat.getByRole('button', { name: 'Sign in' }))

    expect(await view.findByText('Signed in to chat/work.')).toBeTruthy()
    expect(provider.clients).toEqual(['my-app'])
    expect(server.connectionAdds.at(-1)?.oauth).toMatchObject({
      clientId: 'my-app',
      clientSecret: 'my-secret',
    })
  })

  it('removes a connector and signs out an account only after confirming', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('notes', {
        title: 'Notes',
        connections: [testConnection('notes', 'work'), testConnection('notes', 'personal')],
      }),
    )
    server.setConnector(testConnector('wiki', { title: 'Team wiki' }))
    const view = await renderSettings(server)
    await click(
      row(view, 'notes/personal').getByRole('button', { name: 'Show details for notes/personal' }),
    )

    await click(
      row(view, 'notes/personal').getByRole('button', { name: 'Sign out notes/personal' }),
    )
    let dialog = within(screen.getByRole('alertdialog'))
    expect(dialog.getByText('Sign out notes/personal?')).toBeTruthy()
    await click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(server.connector('notes')?.connections).toHaveLength(2)

    await click(
      row(view, 'notes/personal').getByRole('button', { name: 'Sign out notes/personal' }),
    )
    await click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sign out' }))
    expect(await view.findByText('Signed out notes/personal.')).toBeTruthy()
    expect(server.connector('notes')?.connections.map((item) => item.label)).toEqual(['work'])

    await click(card(view, 'Team wiki').getByRole('button', { name: 'Remove Team wiki' }))
    dialog = within(screen.getByRole('alertdialog'))
    expect(dialog.getByText('Remove Team wiki?')).toBeTruthy()
    await click(dialog.getByRole('button', { name: 'Remove' }))
    expect(await view.findByText('Removed Team wiki.')).toBeTruthy()
    expect(view.queryByRole('region', { name: 'Team wiki' })).toBeNull()
    expect(server.connector('wiki')).toBeUndefined()
  })

  it('turns a connector off and on', async () => {
    const server = await startServer()
    server.setConnector(
      testConnector('notes', { title: 'Notes', connections: [testConnection('notes', 'work')] }),
    )
    const view = await renderSettings(server)
    await click(card(view, 'Notes').getByRole('switch', { name: 'Turn Notes off' }))
    expect(await view.findByText('Notes is off.')).toBeTruthy()
    expect(row(view, 'notes/work').getByText('Turned off')).toBeTruthy()
    expect(server.connector('notes')?.enabled).toBe(false)
    expect(
      (card(view, 'Notes').getByRole('button', { name: 'Add Notes account' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('installs from the catalog and adds a custom connector', async () => {
    const server = await startServer()
    server.setCatalog([
      {
        plugin: testCatalogPlugin('notes', {
          title: 'Notes',
          summary: 'Search and edit pages.',
        }),
        connectors: [testConnector('notes', { title: 'Notes' })],
      },
      {
        plugin: testCatalogPlugin('code', {
          title: 'Code hosting',
          summary: 'Issues and reviews.',
        }),
        connectors: [testConnector('code', { title: 'Code hosting' })],
      },
    ])
    const view = await renderSettings(server)
    expect(
      await view.findByText(
        'No connectors yet. Install one from the catalog below or add your own.',
      ),
    ).toBeTruthy()
    await view.findByRole('button', { name: 'Install Notes' })
    fireEvent.change(view.getByRole('searchbox', { name: 'Search' }), {
      target: { value: 'issues' },
    })
    await vi.waitFor(() => expect(view.queryByRole('button', { name: 'Install Notes' })).toBeNull())
    fireEvent.change(view.getByRole('searchbox', { name: 'Search' }), { target: { value: '' } })
    await click(await view.findByRole('button', { name: 'Install Notes' }))
    expect(await view.findByText('Installed Notes.')).toBeTruthy()
    expect(view.getByRole('region', { name: 'Notes' })).toBeTruthy()
    expect(server.connector('notes')?.plugin).toBe('notes')

    fireEvent.change(view.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Team wiki' },
    })
    expect((view.getByRole('textbox', { name: 'ID' }) as HTMLInputElement).value).toBe('team-wiki')
    fireEvent.change(view.getByRole('textbox', { name: 'URL' }), {
      target: { value: 'http://wiki.example.com/mcp' },
    })
    expect(
      (view.getByRole('button', { name: 'Add connector' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    fireEvent.change(view.getByRole('textbox', { name: 'URL' }), {
      target: { value: 'https://wiki.example.com/mcp' },
    })
    await click(view.getByRole('button', { name: 'Add connector' }))
    expect(await view.findByText('Added Team wiki.')).toBeTruthy()
    expect(server.connector('team-wiki')).toMatchObject({
      title: 'Team wiki',
      auth: 'oauth',
      target: { transport: 'http', url: 'https://wiki.example.com/mcp' },
    })
  })

  it('says when the list could not load and never shows it as empty', async () => {
    const server = await startServer()
    server.failNext = 'connector.list'
    const view = await renderSettings(server)
    const alert = await view.findByRole('alert')
    expect(alert.textContent).toContain('Couldn’t list connectors: connector.list failed')
    expect(view.queryByText(/No connectors yet/)).toBeNull()
  })
})

describe('Settings → Connectors visibility', () => {
  async function renderModal(api: ServerConnectorsApi | null) {
    render(
      <AssistantContext.Provider value={environment(api)}>
        <UiProvider container={null}>
          <SettingsModal
            section="connectors"
            versions={null}
            connection={null}
            onSectionChange={vi.fn()}
            onClose={vi.fn()}
          />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    await act(async () => undefined)
  }

  it('hides Connectors when no Maru Server is paired', async () => {
    await renderModal(OFF)
    expect(screen.queryByRole('tab', { name: 'Connectors' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'General', selected: true })).toBeTruthy()
  })

  it('hides Connectors without the desktop bridge', async () => {
    await renderModal(null)
    expect(screen.queryByRole('tab', { name: 'Connectors' })).toBeNull()
  })

  it('shows Connectors while a Maru Server is paired', async () => {
    const server = await startServer()
    server.setConnector(testConnector('notes', { title: 'Notes' }))
    await renderModal(apiOf(await openClient(server)))
    expect(await screen.findByRole('tab', { name: 'Connectors', selected: true })).toBeTruthy()
    expect(await screen.findByRole('region', { name: 'Notes' })).toBeTruthy()
  })

  it('renders nothing when the server is unpaired', async () => {
    const view = openWindow(<ConnectorsSettings api={OFF} />, OFF)
    await act(async () => undefined)
    expect(view.queryByRole('heading', { name: 'Connectors' })).toBeNull()
  })
})
