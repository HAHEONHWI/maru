// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LOCAL_LOCATION,
  NOTIFY_DEFAULTS,
  PLACE_DEFAULTS,
  type HostTestResult,
  type WorkspaceCandidate,
  type WorkspacesSettings as Settings,
} from '../../shared/runs'
import { WorkspaceRecommendations } from './WorkspaceRecommendations'

const GATEWAY: WorkspaceCandidate = {
  source: 'gateway',
  label: 'gateway-box',
  detail: 'Runs your Gateway. Workers start their terminals here.',
  suggested: { host: 'gateway-box', session: 'maru', root: '~/.maru/runs' },
}

const EMPTY: Settings = {
  local: PLACE_DEFAULTS.local,
  remotes: [],
  defaultLocation: LOCAL_LOCATION,
  ...NOTIFY_DEFAULTS,
}

function install(test: HostTestResult, candidates: WorkspaceCandidate[] = [GATEWAY]) {
  let saved = EMPTY
  const runs = {
    candidates: vi.fn(async () =>
      candidates.filter((c) => !saved.remotes.some((r) => r.host === c.suggested.host)),
    ),
    testHost: vi.fn(async () => test),
    settings: vi.fn(async () => ({
      settings: saved,
      locations: [],
      recentFolders: {},
      fromEnv: [],
    })),
    saveSettings: vi.fn(async (next: Settings) => {
      saved = next
      return {
        ok: true as const,
        view: { settings: next, locations: [], recentFolders: {}, fromEnv: [] },
      }
    }),
  }
  Object.assign(window, { maru: { runs } })
  return runs
}

async function renderCards() {
  render(<WorkspaceRecommendations />)
  await act(async () => {})
}

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('WorkspaceRecommendations', () => {
  it('tests the login, then adds the prefilled host in one click', async () => {
    const runs = install({ ok: true, tmux: true })
    await renderCards()
    expect(
      screen.getByRole('heading', { name: 'Add gateway-box as an SSH workspace' }),
    ).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    })
    expect(runs.testHost).toHaveBeenCalledWith('gateway-box')
    expect(runs.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        remotes: [{ host: 'gateway-box', session: 'maru', root: '~/.maru/runs' }],
      }),
    )
    // Added hosts drop out of the recommendations.
    expect(screen.queryByRole('heading', { name: /gateway-box/ })).toBeNull()
  })

  it('explains a missing key and still allows adding the host', async () => {
    const runs = install({
      ok: false,
      problem: 'no-key',
      reason: 'gateway-box refused the ssh key.',
    })
    await renderCards()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    })
    expect(runs.saveSettings).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toMatch(/refused the ssh key.*ssh-add/)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }))
    })
    expect(runs.saveSettings).toHaveBeenCalledTimes(1)
  })

  it('tells how to accept an unknown host key, with the edited host', async () => {
    const runs = install({
      ok: false,
      problem: 'host-key-unknown',
      reason: 'me@gateway-box is not a known host yet.',
    })
    await renderCards()
    fireEvent.change(screen.getByLabelText('ssh host for gateway-box'), {
      target: { value: 'me@gateway-box' },
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    })
    expect(runs.testHost).toHaveBeenCalledWith('me@gateway-box')
    expect(screen.getByRole('status').textContent).toMatch(/Run ssh me@gateway-box once/)
  })

  it('says when tmux is missing and rejects a host ssh could misread', async () => {
    install({ ok: true, tmux: false })
    await renderCards()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    })
    expect(screen.getByRole('status').textContent).toMatch(/tmux is not installed/)
    fireEvent.change(screen.getByLabelText('ssh host for gateway-box'), {
      target: { value: '-oProxyCommand=x' },
    })
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('remembers Not now and shows nothing without candidates or the desktop app', async () => {
    install({ ok: true, tmux: true })
    await renderCards()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('heading', { name: /gateway-box/ })).toBeNull()
    cleanup()
    await renderCards()
    expect(screen.queryByRole('heading', { name: /gateway-box/ })).toBeNull()

    window.localStorage.clear()
    cleanup()
    Object.assign(window, { maru: undefined })
    await renderCards()
    expect(screen.queryByRole('region', { name: 'Recommended workspaces' })).toBeNull()
  })
})
