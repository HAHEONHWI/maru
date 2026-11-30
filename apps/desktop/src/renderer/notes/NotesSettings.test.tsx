/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultApi, VaultUseInput } from '../../shared/vault'
import { UiProvider } from '../assistant/ui'
import { setVaultApi } from './client'
import { createMemoryVault } from './memory'
import { NotesSettings } from './NotesSettings'

afterEach(() => {
  cleanup()
  setVaultApi(null)
})

function renderSettings(api: VaultApi) {
  setVaultApi(api)
  return render(
    <UiProvider container={null}>
      <NotesSettings />
    </UiProvider>,
  )
}

describe('Settings → Notes', () => {
  it('shows the vault folder, git, and the note count', async () => {
    renderSettings(createMemoryVault())
    expect(await screen.findByText('/vaults/Maru Vault')).toBeTruthy()
    expect(screen.getByText('Every change is a git commit')).toBeTruthy()
    expect(screen.getByText('4 notes')).toBeTruthy()
  })

  it('asks before creating a git repository, then retries with initGit', async () => {
    const vault = createMemoryVault()
    const use = vi.fn((input: VaultUseInput) => vault.use(input))
    renderSettings({ ...vault, use })
    await screen.findByText('/vaults/Maru Vault')
    fireEvent.change(screen.getByLabelText('Folder on the server'), {
      target: { value: '/vaults/Notes' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use folder' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Create a git repository?')).toBeTruthy()
    expect(use).toHaveBeenLastCalledWith({ path: '/vaults/Notes', initGit: false })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create and use' }))
    expect(await screen.findByText('Notes now live in /vaults/Notes.')).toBeTruthy()
    expect(use).toHaveBeenLastCalledWith({ path: '/vaults/Notes', initGit: true })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByText('/vaults/Notes')).toBeTruthy()
  })

  it('does not switch when the person cancels', async () => {
    const vault = createMemoryVault()
    const use = vi.fn((input: VaultUseInput) => vault.use(input))
    renderSettings({ ...vault, use })
    await screen.findByText('/vaults/Maru Vault')
    fireEvent.change(screen.getByLabelText('Folder on the server'), {
      target: { value: '/vaults/Notes' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use folder' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    )
    expect(use).toHaveBeenCalledTimes(1)
    expect(screen.getByText('/vaults/Maru Vault')).toBeTruthy()
  })

  it('switches at once to a folder that is already a repository', async () => {
    renderSettings(createMemoryVault())
    await screen.findByText('/vaults/Maru Vault')
    fireEvent.change(screen.getByLabelText('Folder on the server'), {
      target: { value: '/vaults/notes-git' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use folder' }))
    expect(await screen.findByText('Notes now live in /vaults/notes-git.')).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
