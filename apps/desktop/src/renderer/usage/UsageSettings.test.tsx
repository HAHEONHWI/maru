// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UiProvider } from '../assistant/ui'
import { previewUsage, unknownPreview, type UsageLoad } from './fixture'
import { UsageSettings, type UsageSource } from './UsageSettings'

const NOW = Date.parse('2026-03-10T09:00:00.000Z')
const LATER = Date.parse('2026-03-12T09:00:00.000Z')

function renderUsage(source: UsageSource, onManageAccounts?: () => void) {
  return render(
    <UiProvider container={document.body}>
      <UsageSettings source={source} now={() => NOW} onManageAccounts={onManageAccounts} />
    </UiProvider>,
  )
}

function order(): string[] {
  return [...document.querySelectorAll('[data-agent]')].map(
    (node) => node.getAttribute('data-agent') ?? '',
  )
}

afterEach(() => {
  cleanup()
})

describe('UsageSettings', () => {
  it('shows detailed rows by used, with short labels and a warning at 90 percent', async () => {
    renderUsage({ list: async () => ({ ok: true, list: previewUsage(NOW) }) })
    expect((await screen.findByRole('region', { name: 'Usage' })).getAttribute('data-view')).toBe(
      'detailed',
    )
    expect(order()).toEqual(['claude', 'antigravity', 'cursor', 'grok', 'codex'])
    const claude = screen.getByRole('button', { name: 'Claude usage' })
    const claudeText = (claude.textContent ?? '').replaceAll('\u00a0', ' ')
    expect(claudeText).toContain('Claude · Team')
    expect(claude.querySelector('.usage-mark svg')).not.toBeNull()
    expect(claude.querySelector('.usage-mark')?.textContent?.trim()).toBe('')
    expect(within(claude).getByText('This device')).toBeTruthy()
    expect(claude.querySelector('.usage-inline .usage-chip')).not.toBeNull()
    expect(claudeText).toContain('Resets in 3h 22m')
    expect(within(claude).getByRole('meter', { name: '5h' }).getAttribute('aria-valuenow')).toBe(
      '42',
    )
    expect(within(claude).getByRole('meter', { name: 'Fable' }).getAttribute('data-warn')).toBe(
      'true',
    )
    expect(within(claude).getByRole('meter', { name: '5h' }).hasAttribute('data-warn')).toBe(false)
    const anti = screen.getByRole('button', { name: 'Antigravity usage' })
    expect(within(anti).getByRole('meter', { name: 'Gemini wk' })).toBeTruthy()
    expect(within(anti).getByRole('meter', { name: 'Claude/GPT 5h' })).toBeTruthy()
    const cursor = screen.getByRole('button', { name: 'Cursor usage' })
    expect((cursor.textContent ?? '').replaceAll('\u00a0', ' ')).toContain('Cursor · Unified Ultra')
    expect(within(cursor).getByRole('meter', { name: 'Cursor Models' })).toBeTruthy()
    expect(within(cursor).getByRole('meter', { name: 'wk' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Codex usage' }).textContent).toContain(
      'Not installed',
    )
  })

  it('shows one line per agent in compact, using the most-used limit', async () => {
    renderUsage({ list: async () => ({ ok: true, list: previewUsage(NOW) }) })
    fireEvent.click(await screen.findByRole('radio', { name: 'Compact' }))
    expect(screen.getByRole('region', { name: 'Usage' }).getAttribute('data-view')).toBe('compact')
    const claude = screen.getByRole('button', { name: 'Claude usage' })
    expect(claude.textContent).toContain('Fable 96%')
    expect(within(claude).queryByRole('meter', { name: '5h' })).toBeNull()
    expect(within(claude).getByRole('meter', { name: 'Fable' })).toBeTruthy()
  })

  it('opens an agent and lists each limit with its reset', async () => {
    const onManageAccounts = vi.fn()
    renderUsage({ list: async () => ({ ok: true, list: previewUsage(NOW) }) }, onManageAccounts)
    fireEvent.click(await screen.findByRole('button', { name: 'Claude usage' }))
    expect(screen.getByRole('region', { name: 'Usage' }).getAttribute('data-view')).toBe('detail')
    expect(screen.getByRole('heading', { name: 'Claude' })).toBeTruthy()
    expect(screen.getByText('Updated just now')).toBeTruthy()
    expect(screen.getByText('5h · resets in 3h 22m')).toBeTruthy()
    expect(screen.getByText('Fable · resets in 6d 19h')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Team' })).toBeTruthy()
    expect(screen.getByText('This device')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add another account…' }))
    expect(onManageAccounts).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Back to all agents' }))
    expect(screen.getByRole('heading', { name: 'Usage · all agents' })).toBeTruthy()
  })

  it('shows why an agent cannot report, and sorts that agent last', async () => {
    renderUsage({ list: async () => ({ ok: true, list: unknownPreview(NOW) }) })
    const cursor = await screen.findByRole('button', { name: 'Cursor usage' })
    expect(cursor.textContent).toContain('Cursor CLI reports no usage')
    expect(within(cursor).queryByRole('meter')).toBeNull()
    expect(order().at(-1)).toBe('cursor')
  })

  it('shows the word unknown when an agent has no phrase and no limits', async () => {
    const list = previewUsage(NOW)
    const agents = list.agents.map((agent) =>
      agent.agent === 'grok' ? { ...agent, limits: [], unknown: null } : agent,
    )
    renderUsage({ list: async () => ({ ok: true, list: { ...list, agents } }) })
    expect((await screen.findByRole('button', { name: 'Grok usage' })).textContent).toContain(
      'unknown',
    )
  })

  it('does not call a past reset now', async () => {
    const list = previewUsage(NOW)
    const agents = list.agents.map((agent) =>
      agent.agent === 'antigravity'
        ? {
            ...agent,
            limits: [
              {
                name: 'Gemini',
                usedPercent: 0,
                resetsAt: new Date(NOW - 60_000).toISOString(),
                window: null,
              },
            ],
          }
        : agent,
    )
    renderUsage({ list: async () => ({ ok: true, list: { ...list, agents } }) })
    const anti = await screen.findByRole('button', { name: 'Antigravity usage' })
    expect(anti.textContent ?? '').not.toMatch(/resets now/i)
  })

  it('keeps a failed read on screen', async () => {
    const failed: UsageLoad = { ok: false, reason: "Couldn't read Grok usage: the CLI exited" }
    renderUsage({ list: async () => failed })
    expect((await screen.findByRole('alert')).textContent).toBe(failed.reason)
    expect(screen.getByRole('heading', { name: 'Usage · all agents' })).toBeTruthy()
    expect(screen.queryByRole('meter')).toBeNull()
  })

  it('sorts by name', async () => {
    renderUsage({ list: async () => ({ ok: true, list: previewUsage(NOW) }) })
    fireEvent.click(await screen.findByRole('button', { name: 'Sort by Used' }))
    expect(order()).toEqual(['antigravity', 'claude', 'codex', 'cursor', 'grok'])
  })

  it('refreshes and records the new checked time', async () => {
    let checkedAt = new Date(NOW).toISOString()
    const list = vi.fn(async (refresh: boolean) => {
      if (refresh) checkedAt = new Date(LATER).toISOString()
      return { ok: true as const, list: { ...previewUsage(NOW), checkedAt } }
    })
    renderUsage({ list })
    const checked = await screen.findByText('Updated just now')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage' }))
    await waitFor(() =>
      expect(checked.getAttribute('data-checked')).toBe(new Date(LATER).toISOString()),
    )
    expect(list).toHaveBeenCalledWith(true)
  })
})
