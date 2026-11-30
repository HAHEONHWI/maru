// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageListView } from '../../shared/usage'
import { ComposerUsageRing } from './ComposerUsageRing'
import { bindSettingsNav } from './settingsNav'
import { UiProvider } from './ui'

const NOW = Date.parse('2026-03-10T09:00:00.000Z')

function usage(fiveHour: number): UsageListView {
  return {
    checkedAt: '2026-03-10T08:57:00.000Z',
    agents: [
      {
        agent: 'claude',
        device: 'Test box',
        plan: 'Max',
        unknown: null,
        checkedAt: '2026-03-10T08:57:00.000Z',
        limits: [
          {
            name: 'All models',
            usedPercent: fiveHour,
            resetsAt: '2026-03-10T14:30:00.000Z',
            window: 300,
          },
          {
            name: 'All models',
            usedPercent: 18,
            resetsAt: '2026-12-04T10:00:00.000Z',
            window: 10_080,
          },
        ],
      },
    ],
  }
}

let push: ((list: UsageListView) => void) | null = null

beforeEach(() => {
  const bridge = {
    usage: {
      list: vi.fn(async () => ({ ok: true as const, list: usage(42) })),
      onList: (listener: (list: UsageListView) => void) => {
        push = listener
        return () => {
          push = null
        }
      },
    },
  }
  Object.defineProperty(window, 'maru', { configurable: true, value: bridge })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'maru')
  push = null
})

function renderRing(provider: string) {
  return render(
    <UiProvider container={document.body}>
      <ComposerUsageRing provider={provider} now={() => NOW} />
    </UiProvider>,
  )
}

describe('ComposerUsageRing', () => {
  it('shows the higher window, lists each window on hover, and opens Usage on click', async () => {
    const opened: string[] = []
    const unbind = bindSettingsNav((section) => opened.push(section))
    renderRing('claude')
    const ring = await screen.findByRole('button', { name: 'Usage 42%. Open usage settings' })
    expect(ring.getAttribute('data-tone')).toBe('normal')
    fireEvent.focus(ring)
    const tip = await screen.findAllByText(/^5h 42%, resets \d{2}:\d{2}$/)
    expect(tip.length).toBeGreaterThan(0)
    expect(screen.getAllByText('Week 18%, resets Dec 4').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Read 3 min ago').length).toBeGreaterThan(0)
    fireEvent.click(ring)
    expect(opened).toEqual(['usage'])
    unbind()
  })

  it('follows pushed readings, and disappears when the agent signs out', async () => {
    renderRing('claude')
    await screen.findByRole('button', { name: /^Usage 42%/ })
    act(() => push?.(usage(96)))
    expect(screen.getByRole('button', { name: /^Usage 96%/ }).getAttribute('data-tone')).toBe(
      'danger',
    )
    act(() => push?.({ checkedAt: '2026-03-10T09:00:00.000Z', agents: [] }))
    expect(screen.queryByRole('button', { name: /^Usage/ })).toBeNull()
  })

  it('stays hidden for an API-key model', async () => {
    renderRing('anthropic')
    await act(async () => undefined)
    expect(screen.queryByRole('button', { name: /^Usage/ })).toBeNull()
  })
})
