// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UiProvider } from '../assistant/ui'
import { previewUsage, unknownPreview } from './fixture'
import { UsageDock, type UsageSource } from './UsageDock'

const NOW = Date.parse('2026-03-10T09:00:00.000Z')
const LATER = Date.parse('2026-03-12T09:00:00.000Z')

function renderDock(source: UsageSource, onManageAccounts?: () => void) {
  return render(
    <UiProvider container={document.body}>
      <UsageDock source={source} now={() => NOW} onManageAccounts={onManageAccounts} />
    </UiProvider>,
  )
}

function order(): string[] {
  return [...document.querySelectorAll('.usage-agent')].map(
    (node) => node.getAttribute('data-agent') ?? '',
  )
}

afterEach(() => {
  cleanup()
})

describe('UsageDock', () => {
  it('shows four agents in compact, sorted by used, with the generic bar and the hotter callout', async () => {
    const source = { list: vi.fn(async () => previewUsage(NOW)) }
    renderDock(source)
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    expect(screen.getByRole('dialog', { name: 'Usage' }).getAttribute('data-view')).toBe('compact')
    expect(order()).toEqual(['claude', 'cursor', 'grok', 'antigravity'])
    expect(screen.getByRole('button', { name: /Claude/ }).textContent).toContain('Fable 96%')
    expect(screen.getByRole('button', { name: /Claude/ }).textContent).toContain('55%')
    expect(screen.getByRole('button', { name: /Cursor/ }).textContent).toContain('6d 19h')
    expect(screen.getByRole('button', { name: /Antigravity/ }).textContent).toContain('1d 4h')
    const allModels = screen.getByRole('meter', { name: 'All models' })
    expect(allModels.getAttribute('aria-valuenow')).toBe('55')
    expect(allModels.hasAttribute('data-warn')).toBe(false)
    expect(screen.getByText('96% Fable')).toBeTruthy()
    expect(screen.getByText('18% 6d 19h')).toBeTruthy()
  })

  it('lists every limit in detailed, and warns only at 90 percent', async () => {
    renderDock({ list: async () => previewUsage(NOW) })
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Detailed' }))
    expect(screen.getByRole('dialog').getAttribute('data-view')).toBe('detailed')
    const fable = screen.getByRole('meter', { name: 'Fable' })
    expect(fable.getAttribute('aria-valuenow')).toBe('96')
    expect(fable.getAttribute('data-warn')).toBe('true')
    expect(screen.getAllByRole('meter', { name: 'All models' })).toHaveLength(1)
    expect(screen.getByText(/Fable · weekly/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Usage details & history' }))
    expect(screen.getByRole('dialog').getAttribute('data-view')).toBe('detailed')
  })

  it('shows unknown with no bar, and sorts that agent last by used', async () => {
    renderDock({ list: async () => unknownPreview(NOW) })
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    expect(order()).toEqual(['claude', 'grok', 'antigravity', 'cursor'])
    expect(screen.getByRole('button', { name: /Cursor/ }).textContent).toContain('unknown')
    expect(screen.queryByRole('meter', { name: 'Cursor' })).toBeNull()
    expect(screen.getAllByText('unknown').length).toBeGreaterThan(0)
  })

  it('sorts by name', async () => {
    renderDock({ list: async () => previewUsage(NOW) })
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'name' } })
    expect(order()).toEqual(['antigravity', 'claude', 'cursor', 'grok'])
  })

  it('refreshes and shows the new checked time', async () => {
    let checkedAt = new Date(NOW).toISOString()
    const list = vi.fn(async (refresh: boolean) => {
      if (refresh) checkedAt = new Date(LATER).toISOString()
      const preview = previewUsage(NOW)
      return { ...preview, checkedAt }
    })
    renderDock({ list })
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    const before = screen.getByText(/^Checked /).textContent
    const refresh = screen.getAllByRole('button', { name: 'Refresh usage' })[0]
    if (!refresh) throw new Error('missing refresh')
    fireEvent.click(refresh)
    await waitFor(() => expect(screen.getByText(/^Checked /).textContent).not.toBe(before))
    expect(list).toHaveBeenCalledWith(true)
  })

  it('opens account settings and closes', async () => {
    const onManageAccounts = vi.fn()
    renderDock({ list: async () => previewUsage(NOW) }, onManageAccounts)
    fireEvent.click(await screen.findByRole('button', { name: 'Usage, all agents' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage Accounts…' }))
    expect(onManageAccounts).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog', { name: 'Usage' })).toBeNull()
  })
})
