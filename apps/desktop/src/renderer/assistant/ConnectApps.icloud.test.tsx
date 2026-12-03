// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

  it('names a Mac connection after the Mac', () => {
    expect(macLabel('Test Mac')).toBe('test-mac')
    expect(macLabel('  Mac mini (2)  ')).toBe('mac-mini-2')
    expect(macLabel('맥')).toBe('this-mac')
  })
})
