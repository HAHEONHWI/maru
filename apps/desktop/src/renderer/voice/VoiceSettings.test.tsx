// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceBuiltinState, VoiceEngineState } from '@chaeyn/maru-protocol'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import type { VoiceApi, VoiceStatus } from '../../shared/voice'
import { UiProvider } from '../assistant/ui'
import { VoiceSettings } from './VoiceSettings'
import { readRepliesAloudStore } from './voicePrefs'

const EXTERNAL: VoiceEngineState = {
  engine: 'external',
  backend: 'external',
  remote: true,
  ready: false,
  reason: 'not_chosen',
}
const NANO: VoiceEngineState = {
  engine: 'cohere-nano',
  backend: 'builtin',
  remote: false,
  ready: true,
  reason: null,
}
const SUPERTONIC: VoiceEngineState = { ...NANO, engine: 'supertonic' }
const CANORA: VoiceEngineState = { ...NANO, engine: 'canora-korean' }

function statusOf(
  builtin: VoiceBuiltinState,
  external: VoiceStatus['external'] = null,
): VoiceStatus {
  const remote = external ? { ...EXTERNAL, ready: true, reason: null } : EXTERNAL
  return {
    stt: [remote, NANO],
    tts: [remote, CANORA],
    gpuServer: external?.url ?? null,
    builtin,
    external,
    ttsVoice: 'seoyeon',
  }
}

function fakeApi(initial: VoiceStatus = statusOf({ phase: 'installed' })) {
  let status = initial
  const api = {
    status: vi.fn<VoiceApi['status']>(async () => ({ ok: true, value: status })),
    install: vi.fn<VoiceApi['install']>(async () => {
      status = { ...status, builtin: { phase: 'installing', done: 0, total: 997_000_000 } }
      return { ok: true, value: status }
    }),
    setExternal: vi.fn<VoiceApi['setExternal']>(async ({ url, apiKey }) => {
      const keySaved =
        apiKey === undefined
          ? status.external?.url === url && status.external.keySaved
          : apiKey !== null
      status = statusOf(
        status.builtin ?? { phase: 'installed' },
        url === null ? null : { url, keySaved },
      )
      return { ok: true, value: status }
    }),
    setVoice: vi.fn<VoiceApi['setVoice']>(async (voice) => {
      status = { ...status, ttsVoice: voice }
      return { ok: true, value: status }
    }),
  }
  return {
    api,
    change: (next: VoiceStatus) => {
      status = next
    },
  }
}

function serve(api: Partial<VoiceApi>, features?: readonly string[]) {
  const view: MaruServerView = {
    reach: { kind: 'address', url: 'http://test-box.example.com:8787' },
    status: { kind: 'connected', ...(features ? { features } : {}) },
  }
  const maruServer: Partial<MaruServerApi> = {
    get: async () => view,
    onChange: () => () => undefined,
  }
  Object.defineProperty(window, 'maru', {
    value: { connection: { maruServer }, voice: api },
    configurable: true,
    writable: true,
  })
  render(
    <UiProvider container={document.body}>
      <VoiceSettings />
    </UiProvider>,
  )
}

function engineChoice(name: 'Built-in' | 'External'): HTMLElement {
  return screen.getByRole('radio', { name })
}

async function chooseExternal(): Promise<HTMLInputElement> {
  fireEvent.click(await screen.findByRole('radio', { name: 'External' }))
  return (await screen.findByLabelText('Server address')) as HTMLInputElement
}

function save(field: HTMLElement): void {
  fireEvent.click(
    within(field.closest('form') as HTMLFormElement).getByRole('button', { name: 'Save' }),
  )
}

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  readRepliesAloudStore.reset()
  delete (window as { maru?: unknown }).maru
})

describe('Voice settings', () => {
  it('shows the update notice for a server without voice and never asks it', async () => {
    const { api } = fakeApi()
    serve(api, ['hello', 'app.version'])
    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
    expect(api.status).not.toHaveBeenCalled()
  })

  it('keeps Read replies aloud and shows the update notice for the engine on a server with the old engines', async () => {
    const { api } = fakeApi({ stt: [], tts: [SUPERTONIC], gpuServer: null })
    serve(api, ['hello', 'app.version', 'voice.status', 'voice.tts.open', 'voice.gpu.set'])
    expect(await screen.findByRole('switch', { name: 'Read replies aloud' })).toBeTruthy()
    expect(screen.getAllByText('This needs a newer Maru Server. Update Maru Server.')).toHaveLength(
      2,
    )
    expect(screen.queryByRole('radio', { name: 'Built-in' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Seoyeon' })).toBeNull()
  })

  it('reads replies in Seoyeon by default and switches the built-in voice to Minjun', async () => {
    const { api } = fakeApi()
    serve(api)
    const group = await screen.findByRole('radiogroup', { name: 'Voice' })
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => [radio.textContent, radio.getAttribute('aria-checked')]),
    ).toEqual([
      ['Seoyeon', 'true'],
      ['Minjun', 'false'],
    ])
    fireEvent.click(within(group).getByRole('radio', { name: 'Minjun' }))
    await waitFor(() =>
      expect(
        within(group).getByRole('radio', { name: 'Minjun' }).getAttribute('aria-checked'),
      ).toBe('true'),
    )
    expect(api.setVoice).toHaveBeenCalledExactlyOnceWith('minjun')
  })

  it('shows the update notice in place of the voice choice on a server from before it, and never calls it', async () => {
    const { api } = fakeApi()
    serve(api, ['hello', 'app.version', 'voice.status', 'voice.tts.open', 'voice.install'])
    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Voice' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'Built-in' })).toBeTruthy()
    expect(api.setVoice).not.toHaveBeenCalled()
  })

  it('offers exactly two engines with Built-in chosen by default and installed', async () => {
    serve(fakeApi().api)
    const group = await screen.findByRole('radiogroup', { name: 'Engine' })
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Built-in', 'External'])
    expect(engineChoice('Built-in').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Installed')).toBeTruthy()
    expect(screen.queryByLabelText('Server address')).toBeNull()
  })

  it('installs the built-in engine with progress until it is installed', async () => {
    const { api, change } = fakeApi(statusOf({ phase: 'missing' }))
    serve(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Install' }))
    expect(await screen.findByText('Installing…')).toBeTruthy()
    expect(screen.getByText('0 MB of 997 MB')).toBeTruthy()
    expect(api.install).toHaveBeenCalledOnce()
    change(statusOf({ phase: 'installing', done: 498_000_000, total: 997_000_000 }))
    expect(await screen.findByText('498 MB of 997 MB', {}, { timeout: 3_000 })).toBeTruthy()
    change(statusOf({ phase: 'installed' }))
    expect(await screen.findByText('Installed', {}, { timeout: 3_000 })).toBeTruthy()
  })

  it('shows a failed install with its reason and retries', async () => {
    const { api } = fakeApi(
      statusOf({ phase: 'failed', error: 'encoder.int8.onnx: checksum mismatch' }),
    )
    serve(api)
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The install failed: encoder.int8.onnx: checksum mismatch',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Installing…')).toBeTruthy()
    expect(api.install).toHaveBeenCalledOnce()
  })

  it('says when this system has no built-in engine', async () => {
    serve(fakeApi(statusOf({ phase: 'unsupported' })).api)
    expect(await screen.findByText('Not available on this system')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull()
  })

  it('sends nothing when External is chosen until the address is saved', async () => {
    const { api } = fakeApi()
    serve(api)
    const field = await chooseExternal()
    expect(engineChoice('External').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('Takes over when the external server is unreachable.')).toBeTruthy()
    expect(api.setExternal).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'gpu-box:8000' } })
    save(field)
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter an address that starts with http:// or https://.',
    )
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(api.setExternal).not.toHaveBeenCalled()
  })

  it('saves an address with a key, shows it reachable, removes the key, and goes back to Built-in', async () => {
    const { api } = fakeApi()
    serve(api)
    const field = await chooseExternal()
    fireEvent.change(field, { target: { value: ' https://speech.example.com ' } })
    const key = screen.getByLabelText('API key (optional)') as HTMLInputElement
    fireEvent.input(key, { target: { value: 'test-key-0001' } })
    save(field)
    expect(await screen.findByText('Reachable · Key saved')).toBeTruthy()
    expect(api.setExternal).toHaveBeenCalledExactlyOnceWith({
      url: 'https://speech.example.com',
      apiKey: 'test-key-0001',
    })
    expect((screen.getByLabelText('Replace API key') as HTMLInputElement).value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Remove key' }))
    expect(await screen.findByText('Reachable')).toBeTruthy()
    expect(api.setExternal).toHaveBeenLastCalledWith({
      url: 'https://speech.example.com',
      apiKey: null,
    })

    fireEvent.click(engineChoice('Built-in'))
    await waitFor(() => expect(screen.queryByLabelText('Server address')).toBeNull())
    expect(api.setExternal).toHaveBeenLastCalledWith({ url: null })
    expect(engineChoice('Built-in').getAttribute('aria-checked')).toBe('true')
  })

  it('opens on External when an address is saved and says when it is unreachable', async () => {
    const saved = statusOf({ phase: 'installed' }, { url: 'http://gpu-box:8000', keySaved: false })
    serve(fakeApi({ ...saved, stt: [{ ...EXTERNAL, reason: 'unreachable' }, NANO] }).api)
    expect(await screen.findByText('Unreachable, using the built-in engine')).toBeTruthy()
    expect(engineChoice('External').getAttribute('aria-checked')).toBe('true')
    expect((screen.getByLabelText('Server address') as HTMLInputElement).value).toBe(
      'http://gpu-box:8000',
    )
  })

  it('shows a failed save under the card and keeps the address', async () => {
    const { api } = fakeApi()
    api.setExternal.mockResolvedValueOnce({ ok: false, code: 'failed', error: 'timed out' })
    serve(api)
    const field = await chooseExternal()
    fireEvent.change(field, { target: { value: 'http://gpu-box:8000' } })
    save(field)
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t change the voice engine: timed out',
    )
    expect((screen.getByLabelText('Server address') as HTMLInputElement).value).toBe(
      'http://gpu-box:8000',
    )
  })

  it('tells once that the saved Soniox key was removed', async () => {
    serve(fakeApi({ ...statusOf({ phase: 'installed' }), notice: 'soniox_removed' }).api)
    expect(
      await screen.findByText('Soniox is no longer supported. Maru deleted the saved Soniox key.'),
    ).toBeTruthy()
  })

  it('offers Check again after the settings could not be read', async () => {
    const { api } = fakeApi()
    api.status.mockResolvedValueOnce({
      ok: false,
      code: 'offline',
      error: 'Maru Server is not connected.',
    })
    serve(api)
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t read the voice settings: Maru Server is not connected.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByRole('radiogroup', { name: 'Engine' })).toBeTruthy()
  })

  it('toggles Read replies aloud and persists the preference', async () => {
    serve(fakeApi().api)
    const toggle = await screen.findByRole('switch', { name: 'Read replies aloud' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(readRepliesAloudStore.get()).toBe(true)
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(readRepliesAloudStore.get()).toBe(false)
  })
})
