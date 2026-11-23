// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MaruServerStatus } from '../../shared/connection'
import { getStartedSteps, type GetStartedAccount } from '../../shared/get-started'
import { GetStarted } from './GetStarted'

function renderSteps(status: MaruServerStatus, accounts: GetStartedAccount[] = [], bots = 0) {
  const handlers = {
    onInstallServer: vi.fn(),
    onOpenConnection: vi.fn(),
    onOpenAccount: vi.fn(),
    onNewBot: vi.fn(),
    onSkip: vi.fn(),
  }
  render(
    <GetStarted
      steps={getStartedSteps({ server: status, accounts, bots })}
      status={status}
      {...handlers}
    />,
  )
  return handlers
}

describe('GetStarted', () => {
  afterEach(cleanup)

  it('offers install and pairing on the server step only', () => {
    const handlers = renderSteps({ kind: 'off' })

    expect(screen.getByRole('heading', { name: 'Get started' })).toBeTruthy()
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]?.getAttribute('aria-current')).toBe('step')
    expect(items[1]?.getAttribute('data-state')).toBe('waiting')
    expect(screen.queryByRole('button', { name: 'Connect an account' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create your first bot' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Install on this computer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pair with a server' }))
    expect(handlers.onInstallServer).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenConnection).toHaveBeenCalledTimes(1)
  })

  it('points at Connection settings while the server connects', () => {
    renderSteps({ kind: 'connecting' })
    expect(screen.queryByRole('button', { name: 'Install on this computer' })).toBeNull()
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
