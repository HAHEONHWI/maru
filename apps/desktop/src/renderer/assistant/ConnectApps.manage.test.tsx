// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerConnectorsApi } from '../../shared/server-connectors'
import type { ConnectAppsTarget } from './connectAppsNav'
import { ConnectAppsDialog } from './ConnectApps'
import { createFakeConnectors } from './fakeConnectors'
import { UiProvider } from './ui'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

function mount(target: ConnectAppsTarget | null = null, api = createFakeConnectors()) {
  render(
    <UiProvider container={document.body}>
      <ConnectAppsDialog api={api} open target={target} onOpenChange={() => undefined} />
    </UiProvider>,
  )
  return api
}

async function openApp(name: string) {
  fireEvent.click(await screen.findByRole('button', { name }))
  return await screen.findByRole('region', { name: 'Accounts' })
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`no item at ${String(index)}`)
  return item
}

async function snapshotOf(api: ServerConnectorsApi) {
  const snapshot = await api.snapshot()
  if (snapshot.state !== 'ready') throw new Error('not ready')
  return snapshot.connectors
}

describe('Connect apps, managing an app', () => {
  it('names each account by its email and adds a second account from the app page', async () => {
    const api = mount()
    const accounts = await openApp('Notes')
    const rows = within(accounts).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(at(rows, 0)).getByText('work@example.com')).toBeTruthy()
    expect(within(at(rows, 0)).getByText('Default')).toBeTruthy()
    expect(within(at(rows, 1)).getByText('Notes')).toBeTruthy()
    expect(within(at(rows, 1)).getByText('Needs sign-in')).toBeTruthy()

    fireEvent.click(within(accounts).getByRole('button', { name: 'Add Notes account' }))
    fireEvent.change(await within(accounts).findByPlaceholderText('work'), {
      target: { value: 'school' },
    })
    await act(async () => {
      fireEvent.click(within(accounts).getByRole('button', { name: 'Sign in' }))
    })
    await waitFor(() => expect(within(accounts).getAllByRole('listitem')).toHaveLength(3))
    expect(within(accounts).getByText('notes/school')).toBeTruthy()
    const notes = (await snapshotOf(api)).find((connector) => connector.id === 'notes')
    expect(notes?.connections.map((connection) => connection.label)).toEqual([
      'work',
      'personal',
      'school',
    ])
  })

  it('lists a failing app first with its reason and signs in again on the failing row', async () => {
    mount({ view: 'connected' })
    const first = at(await screen.findAllByRole('article'), 0)
    expect(within(first).getByRole('status').textContent).toMatch(
      /Needs permission|Needs sign-in|Error/,
    )
    const chat = screen.getByRole('button', { name: 'Team chat' }).closest('article')
    if (!chat) throw new Error('no Team chat card')
    expect(within(chat).getByRole('status').textContent).toContain(
      'The server did not answer in 30 seconds.',
    )
    const titles = screen.getAllByRole('article').map((card) => card.textContent ?? '')
    const firstOk = titles.findIndex((text) => !/Needs|Error/.test(text))
    expect(titles.slice(0, firstOk).every((text) => /Needs|Error/.test(text))).toBe(true)

    fireEvent.click(within(chat).getByRole('button', { name: 'Team chat' }))
    const accounts = await screen.findByRole('region', { name: 'Accounts' })
    const row = within(accounts).getByRole('listitem')
    expect(row.getAttribute('data-focused')).toBe('true')
    expect(within(row).getByText('Error')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Sign in again chat/work' }))
    await act(async () => {
      fireEvent.click(await within(accounts).findByRole('button', { name: 'Sign in' }))
    })
    await waitFor(() => expect(within(accounts).getByText('Connected')).toBeTruthy())
    expect(within(accounts).queryByText('Error')).toBeNull()
  })

  it('opens the app on the failing row from a connection target', async () => {
    mount({ connection: 'chat-work' })
    const accounts = await screen.findByRole('region', { name: 'Accounts' })
    const row = within(accounts).getByRole('listitem')
    expect(row.getAttribute('data-focused')).toBe('true')
    expect(row.getAttribute('aria-label')).toContain('chat/work')
  })

  it('renames, makes default, and signs out a connection', async () => {
    const api = mount()
    const accounts = await openApp('Google Drive')
    const row = at(within(accounts).getAllByRole('listitem'), 0)
    fireEvent.keyDown(within(row).getByRole('button', { name: 'Actions for drive/school' }), {
      key: 'ArrowDown',
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const label = within(row).getByLabelText('Label')
    fireEvent.change(label, { target: { value: 'campus' } })
    await act(async () => {
      fireEvent.click(within(row).getByRole('button', { name: 'Save' }))
    })
    await waitFor(async () => {
      const drive = (await snapshotOf(api)).find((connector) => connector.id === 'drive')
      expect(drive?.connections[0]?.label).toBe('campus')
    })

    fireEvent.keyDown(within(row).getByRole('button', { name: 'Actions for drive/campus' }), {
      key: 'ArrowDown',
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
    })
    await waitFor(async () => {
      const drive = (await snapshotOf(api)).find((connector) => connector.id === 'drive')
      expect(drive?.connections).toEqual([])
    })
  })

  it('groups tools by effect and saves a rule change at once', async () => {
    const api = mount()
    await openApp('Notes')
    const permissions = await screen.findByRole('region', { name: 'Permissions' })
    expect(within(permissions).getByRole('region', { name: 'Notes Read' })).toBeTruthy()
    expect(within(permissions).getByRole('region', { name: 'Notes Irreversible' })).toBeTruthy()
    const rule = within(permissions).getByRole('combobox', { name: 'Rule for create page' })
    expect((rule as HTMLSelectElement).value).toBe('write')
    await act(async () => {
      fireEvent.change(rule, { target: { value: 'send' } })
    })
    await waitFor(() =>
      expect(within(permissions).getByRole('region', { name: 'Notes Send' })).toBeTruthy(),
    )
    const notes = (await snapshotOf(api)).find((connector) => connector.id === 'notes')
    const tool = notes?.connections[0]?.tools.find((item) => item.name === 'create_page')
    expect(tool).toMatchObject({ effect: 'send', chosen: true })
  })

  it('adds a custom connector from the store and lists it', async () => {
    const api = mount()
    fireEvent.click(await screen.findByRole('button', { name: 'Add a custom connector' }))
    fireEvent.change(await screen.findByPlaceholderText('Team wiki'), {
      target: { value: 'Study notes' },
    })
    fireEvent.change(screen.getByPlaceholderText(/^https:\/\//), {
      target: { value: 'https://study.example.com/mcp' },
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add connector' }))
    })
    expect(await screen.findByRole('button', { name: 'Study notes' })).toBeTruthy()
    const added = (await snapshotOf(api)).find((connector) => connector.title === 'Study notes')
    expect(added?.plugin).toBeNull()
  })
})
