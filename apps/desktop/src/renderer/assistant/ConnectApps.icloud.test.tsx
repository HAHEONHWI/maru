// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerConnectInput, ServerConnectorsApi } from '../../shared/server-connectors'
import { ConnectAppsDialog } from './ConnectApps'
import { macLabel } from './connect-apps'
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
  delete (globalThis as { __maruThisMac?: string }).__maruThisMac
})

function mount(): { api: ServerConnectorsApi; connects: ServerConnectInput[] } {
  const fake = createFakeConnectors()
  const connects: ServerConnectInput[] = []
  const api: ServerConnectorsApi = {
    ...fake,
    connect: (input) => {
      connects.push(input)
      return fake.connect(input)
    },
  }
  render(
    <UiProvider container={document.body}>
      <ConnectAppsDialog api={api} open onOpenChange={() => undefined} />
    </UiProvider>,
  )
  return { api, connects }
}

async function openICloud() {
  const card = (await screen.findByText('iCloud')).closest('article')
  if (!card) throw new Error('no iCloud card')
  fireEvent.click(within(card).getByRole('button', { name: 'iCloud' }))
  await screen.findByRole('heading', { name: 'iCloud', level: 3 })
}

describe('Connect apps, iCloud on a Mac', () => {
  it('makes This Mac the first and chosen way, with one button and no password', async () => {
    const { connects } = mount()
    await openICloud()
    const ways = await screen.findByRole('radiogroup', { name: 'How to connect' })
    const radios = within(ways).getAllByRole('radio')
    expect(radios.map((item) => item.textContent)).toEqual(['This Mac', 'App-specific password'])
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByLabelText('App-specific password', { selector: 'input' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Allow iCloud on Test Mac' }))
    await waitFor(() => expect(connects).toHaveLength(1))
    expect(connects[0]).toEqual({
      connector: 'icloud-mac',
      label: 'test-mac',
      plugin: 'icloud',
      fields: [{ field: 'mac', value: 'dev-test-mac' }],
    })
    await waitFor(() =>
      expect(document.querySelector('.connect-apps-access')?.textContent).toMatch(
        /Contacts denied/,
      ),
    )
  })

  it('keeps the app-specific password as the second way, which works when the Mac is off', async () => {
    const { connects } = mount()
    await openICloud()
    fireEvent.click(await screen.findByRole('radio', { name: 'App-specific password' }))
    expect(screen.getByText('Works when the Mac is off.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Apple ID email'), {
      target: { value: 'test@example.com' },
    })
    fireEvent.change(screen.getByLabelText('App-specific password', { selector: 'input' }), {
      target: { value: 'abcd-efgh-ijkl-mnop' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connect iCloud' }))
    await waitFor(() => expect(connects).toHaveLength(1))
    expect(connects[0]?.connector).toBe('icloud')
    expect(connects[0]?.label).toBe('primary')
  })

  it('shows only the password way when this app is not on a Mac the server can reach', async () => {
    ;(globalThis as { __maruThisMac?: string }).__maruThisMac = 'none'
    mount()
    await openICloud()
    expect(await screen.findByLabelText('Apple ID email')).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'How to connect' })).toBeNull()
    expect(screen.queryByText('Works when the Mac is off.')).toBeNull()
  })

  it('folds permissions by part and moves every tool of one effect in a part at once', async () => {
    const { api } = mount()
    await openICloud()
    fireEvent.click(screen.getByRole('button', { name: 'Allow iCloud on Test Mac' }))
    const permissions = await screen.findByRole('region', { name: 'Permissions' })
    const toggle = within(permissions).getByRole('button', { name: /^Permissions/ })
    expect(toggle.textContent).toContain('10 Read, 9 Write, 1 Send, 3 Irreversible')
    fireEvent.click(toggle)
    const parts = within(permissions)
      .getAllByRole('button')
      .filter((button) => button !== toggle)
      .map((button) => button.textContent)
    expect(parts).toEqual([
      'Mail3 Read, 3 Write, 1 Send, 1 Irreversible',
      'Calendar3 Read, 2 Write, 1 Irreversible',
      'Reminders2 Read, 2 Write',
      'Contacts2 Read, 2 Write, 1 Irreversible',
    ])
    fireEvent.click(within(permissions).getByRole('button', { name: /^Mail/ }))
    const mail = within(permissions).getByRole('region', { name: 'iCloud on a Mac Mail' })
    await act(async () => {
      fireEvent.change(
        within(mail).getByRole('combobox', { name: 'Rule for every Write tool in Mail' }),
        { target: { value: 'irreversible' } },
      )
    })
    await waitFor(() => expect(within(mail).getByText('Irreversible · 4 tools')).toBeTruthy())
    const snapshot = await api.snapshot()
    if (snapshot.state !== 'ready') throw new Error('not ready')
    const tools = snapshot.connectors.find((item) => item.id === 'icloud-mac')?.connections[0]
      ?.tools
    const effect = (name: string) => tools?.find((item) => item.name === name)?.effect
    expect(['mark', 'move', 'create_draft'].map((verb) => effect(`icloud_mail_${verb}`))).toEqual([
      'irreversible',
      'irreversible',
      'irreversible',
    ])
    expect(effect('icloud_calendar_create_event')).toBe('write')
    fireEvent.click(within(mail).getByRole('button', { name: 'Each tool' }))
    const each = within(mail).getByRole('combobox', { name: 'Rule for icloud mail mark' })
    expect((each as HTMLSelectElement).value).toBe('irreversible')
  })

  it('names a Mac connection after the Mac', () => {
    expect(macLabel('Test Mac')).toBe('test-mac')
    expect(macLabel('  Mac mini (2)  ')).toBe('mac-mini-2')
    expect(macLabel('맥')).toBe('this-mac')
  })
})
