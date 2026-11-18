// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_LOCATION } from '../../shared/runs'
import type { SetupSnapshot } from '../../shared/setup'
import { SetupCheckSettings } from './SetupCheckSettings'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
  delete (window as { maru?: unknown }).maru
})

const SNAPSHOT: SetupSnapshot = {
  homebrewInstallCommand:
    '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
  openOnLaunch: true,
  locations: [
    {
      location: LOCAL_LOCATION,
      label: 'This Mac',
      probe: {
        os: 'darwin',
        packageManager: 'brew',
        tools: {
          tmux: false,
          libfuse2: false,
          'claude-code': true,
          cursor: false,
        },
        problem: null,
      },
      rows: [
        {
          id: 'tmux',
          label: 'tmux',
          why: 'Runs and lasting terminals need a tmux session on the host.',
          level: 'required',
          present: false,
          command: 'brew install tmux',
          needsHomebrew: false,
        },
        {
          id: 'claude-code',
          label: 'Claude Code',
          why: 'Optional run engine on that host.',
          level: 'optional',
          present: true,
          command: 'curl -fsSL https://claude.ai/install.sh | bash',
          needsHomebrew: false,
        },
      ],
    },
  ],
}

function renderSetup(snapshot: SetupSnapshot = SNAPSHOT) {
  const setup = {
    snapshot: vi.fn(async () => snapshot),
    install: vi.fn(async () => ({ ok: true as const, stdout: '' })),
    dismiss: vi.fn(async () => undefined),
    copy: vi.fn(async () => undefined),
  }
  ;(window as unknown as { maru: { setup: typeof setup } }).maru = { setup }
  render(
    <UiProvider container={null}>
      <SetupCheckSettings />
    </UiProvider>,
  )
  return setup
}

describe('SetupCheckSettings', () => {
  it('lists missing required tools with Install and Copy command', async () => {
    const setup = renderSetup()
    expect(await screen.findByRole('heading', { name: 'This Mac' })).toBeTruthy()
    expect(screen.getByText('tmux')).toBeTruthy()
    expect(screen.getByText('brew install tmux')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Copy command' }).length).toBeGreaterThan(0)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    })
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/brew install tmux/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }))
    })
    expect(setup.install).toHaveBeenCalledWith({
      location: LOCAL_LOCATION,
      command: 'brew install tmux',
    })
  })

  it('explains when the desktop bridge is missing', async () => {
    render(
      <UiProvider container={null}>
        <SetupCheckSettings />
      </UiProvider>,
    )
    expect(await screen.findByText('Setup check needs the desktop app.')).toBeTruthy()
  })
})
