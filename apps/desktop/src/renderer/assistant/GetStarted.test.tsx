// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MaruServerStatus } from '../../shared/connection'
import { getStartedSteps, type GetStartedAccount } from '../../shared/get-started'
import type { SetupPlaceApi } from '../../shared/setup'
import { createFakePlace, type FakePlaceMode } from './fakePlace'
import { GetStarted } from './GetStarted'
import { UiProvider } from './ui'

function renderSteps(
  status: MaruServerStatus,
  accounts: GetStartedAccount[] = [],
  bots = 0,
  placeApi: SetupPlaceApi | null = null,
) {
  const handlers = {
    onOpenConnection: vi.fn(),
    onOpenAccount: vi.fn(),
    onNewBot: vi.fn(),
    onSkip: vi.fn(),
  }
  render(
    <UiProvider container={document.body}>
      <GetStarted
        steps={getStartedSteps({ server: status, accounts, bots })}
        status={status}
        placeApi={placeApi}
        {...handlers}
      />
    </UiProvider>,
  )
  return handlers
}

describe('GetStarted', () => {
  afterEach(cleanup)

  it('offers three places on the server step only', () => {
    const handlers = renderSteps({ kind: 'off' })

    expect(screen.getByRole('heading', { name: 'Get started' })).toBeTruthy()
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]?.getAttribute('aria-current')).toBe('step')
    expect(items[1]?.getAttribute('data-state')).toBe('waiting')
    expect(screen.queryByRole('button', { name: 'Connect an account' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create your first bot' })).toBeNull()

    expect(items[0]?.textContent).toContain('Choose where Maru lives')
    const cards = within(screen.getByRole('group', { name: 'Where Maru lives' }))
    expect(cards.getAllByRole('button').map((card) => card.getAttribute('data-choice'))).toEqual([
      'local',
      'ssh',
      'address',
    ])
    fireEvent.click(cards.getAllByRole('button')[0] as HTMLElement)
    expect(handlers.onOpenConnection).toHaveBeenCalledTimes(1)
  })

  it('points at Connection settings while the server connects', () => {
    renderSteps({ kind: 'connecting' })
    expect(screen.queryByRole('group', { name: 'Where Maru lives' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Open Connection settings' })).toBeTruthy()
  })

  it('ticks the server step and asks for an account next', () => {
    const handlers = renderSteps({ kind: 'connected' })
    const items = screen.getAllByRole('listitem')
    expect(items[0]?.getAttribute('data-state')).toBe('done')
    expect(items[0]?.textContent).toContain('Done')
    fireEvent.click(screen.getByRole('button', { name: 'Connect an account' }))
    expect(handlers.onOpenAccount).toHaveBeenCalledTimes(1)
  })

  it('ends on the first bot and can be skipped', () => {
    const handlers = renderSteps({ kind: 'connected' }, [{ label: 'Claude', tone: 'ok' }])
    fireEvent.click(screen.getByRole('button', { name: 'Create your first bot' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skip setup' }))
    expect(handlers.onNewBot).toHaveBeenCalledTimes(1)
    expect(handlers.onSkip).toHaveBeenCalledTimes(1)
  })
})

function pick(name: RegExp, mode: FakePlaceMode = 'connected') {
  const api = createFakePlace(mode)
  const spy = vi.spyOn(api, 'placeServer')
  renderSteps({ kind: 'off' }, [], 0, api)
  fireEvent.click(screen.getByRole('button', { name }))
  return { api, spy, dialog: within(screen.getByRole('dialog')) }
}

describe('Choose where Maru lives', () => {
  afterEach(cleanup)

  it('finishes each choice with a fake target', async () => {
    const local = pick(/^This computer/)
    fireEvent.click(local.dialog.getByRole('button', { name: 'Install and connect' }))
    expect(await local.dialog.findByRole('status')).toBeTruthy()
    expect(local.spy).toHaveBeenCalledWith({ kind: 'local' }, 'check')
    fireEvent.click(local.dialog.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    cleanup()

    const ssh = pick(/^Another computer/)
    const start = ssh.dialog.getByRole('button', { name: 'Install and connect' })
    expect(start.hasAttribute('disabled')).toBe(true)
    fireEvent.change(ssh.dialog.getByLabelText('ssh host'), { target: { value: ' test-box ' } })
    fireEvent.click(start)
    expect(await ssh.dialog.findByRole('status')).toBeTruthy()
    expect(ssh.spy).toHaveBeenCalledWith({ kind: 'ssh', host: 'test-box' }, 'check')
    expect(ssh.dialog.getByRole('note').textContent).toContain('enable-linger')
    cleanup()

    const address = pick(/^A computer that already runs Maru/)
    fireEvent.change(address.dialog.getByLabelText('Maru Server address'), {
      target: { value: 'wss://maru.example.com' },
    })
    fireEvent.change(address.dialog.getByLabelText('Pairing code'), {
      target: { value: 'test-code' },
    })
    fireEvent.click(address.dialog.getByRole('button', { name: 'Pair' }))
    expect(await address.dialog.findByRole('status')).toBeTruthy()
    expect(address.dialog.getAllByRole('listitem')).toHaveLength(2)
  })

  it('shows a failed stage, tries again from it, and goes back to the cards', async () => {
    const t = pick(/^This computer/, 'fail')
    fireEvent.click(t.dialog.getByRole('button', { name: 'Install and connect' }))
    expect((await t.dialog.findByRole('alert')).textContent).toMatch(/needs Node 24/)
    fireEvent.click(t.dialog.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(t.spy).toHaveBeenLastCalledWith({ kind: 'local' }, 'install'))
    await t.dialog.findByRole('alert')
    fireEvent.click(t.dialog.getByRole('button', { name: 'Choose another place' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('group', { name: 'Where Maru lives' })).toBeTruthy()
  })
})
