// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceEngineState } from '@chaeyn/maru-protocol'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import type { VoiceApi, VoiceStatus } from '../../shared/voice'
import { UiProvider } from '../assistant/ui'
import { VoiceSettings } from './VoiceSettings'
import { readRepliesAloudStore } from './voicePrefs'

const VLLM: VoiceEngineState = {
  engine: 'vllm',
  backend: 'gpu-server',
  remote: true,
  ready: false,
  reason: 'not_chosen',
}
const WHISPER: VoiceEngineState = {
  engine: 'whisper-cpp',
  backend: 'local',
  remote: false,
  ready: true,
  reason: null,
}
const SUPERTONIC: VoiceEngineState = {
  ...WHISPER,
  engine: 'supertonic',
  ready: false,
  reason: 'no_model',
}
const SONIOX: VoiceEngineState = {
  engine: 'soniox',
  backend: 'api',
  remote: true,
  ready: false,
  reason: 'not_chosen',
}

function fakeApi(
  initial: VoiceStatus = {
    stt: [VLLM, WHISPER],
    tts: [SUPERTONIC],
    gpuServer: null,
    api: { configured: false, enabled: false },
  },
) {
  let status = initial
  const api = {
    status: vi.fn<VoiceApi['status']>(async () => ({ ok: true, value: status })),
    setGpu: vi.fn<VoiceApi['setGpu']>(async (url) => {
      status = {
        ...status,
        gpuServer: url,
        stt: [url ? { ...VLLM, ready: true, reason: null } : VLLM, WHISPER],
      }
      return { ok: true, value: status }
    }),
    setApi: vi.fn<VoiceApi['setApi']>(async (input) => {
      const prev = status.api ?? { configured: false, enabled: false }
      let next = prev
      if (input.apiKey === null) {
        next = { configured: false, enabled: false }
      } else if (input.apiKey !== undefined) {
        next = {
          configured: true,
          enabled: input.enabled ?? prev.enabled,
          ...(input.apiKey.length >= 12 ? { last4: input.apiKey.slice(-4) } : {}),
        }
      } else if (input.enabled !== undefined) {
        next = { ...prev, enabled: input.enabled }
      }
      const sonioxReady = next.configured && next.enabled
      status = {
        ...status,
        api: next,
        stt: status.stt.map((engine) =>
          engine.engine === 'soniox'
            ? { ...engine, ready: sonioxReady, reason: sonioxReady ? null : 'not_chosen' }
            : engine,
        ),
        ...(status.tts
          ? {
              tts: status.tts.map((engine) =>
                engine.engine === 'soniox'
                  ? { ...engine, ready: sonioxReady, reason: sonioxReady ? null : 'not_chosen' }
                  : engine,
              ),
            }
          : {}),
      }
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

function rows(): string[] {
  const list = screen.getByRole('list', { name: 'Voice engines' })
  return within(list)
    .getAllByRole('listitem')
    .map((row) => row.textContent ?? '')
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

  it('lists voice input engines, then read aloud engines, with their backend and state', async () => {
    serve(fakeApi().api)
    await screen.findByRole('list', { name: 'Voice engines' })
    expect(rows()).toEqual([
      'vLLMVoice input · GPU serverNot chosen',
      'whisper.cppVoice input · Maru ServerReady',
      'Supertonic 3Read aloud · Maru ServerNo model',
    ])
  })

  it('reads a slice-1 answer with no read aloud engines', async () => {
    serve(fakeApi({ stt: [WHISPER] }).api)
    await screen.findByRole('list', { name: 'Voice engines' })
    expect(rows()).toEqual(['whisper.cppVoice input · Maru ServerReady'])
  })

  it('refuses an address that is not http or https in the field without sending it', async () => {
    const { api } = fakeApi()
    serve(api)
    const field = await screen.findByLabelText('GPU server address')
    fireEvent.change(field, { target: { value: 'gpu-box:8000' } })
    fireEvent.click(
      within(field.closest('form') as HTMLFormElement).getByRole('button', { name: 'Save' }),
    )
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter an address that starts with http:// or https://.',
    )
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(api.setGpu).not.toHaveBeenCalled()
  })

  it('saves an address, shows the new engine state, and removes it again', async () => {
    const { api } = fakeApi()
    serve(api)
    const field = await screen.findByLabelText('GPU server address')
    fireEvent.change(field, { target: { value: ' http://gpu-box:8000 ' } })
    fireEvent.click(
      within(field.closest('form') as HTMLFormElement).getByRole('button', { name: 'Save' }),
    )
    await waitFor(() => expect(rows()[0]).toBe('vLLMVoice input · GPU serverReady'))
    expect(api.setGpu).toHaveBeenCalledExactlyOnceWith('http://gpu-box:8000')
    const savedField = screen.getByLabelText('GPU server address') as HTMLInputElement
    expect(savedField.value).toBe('http://gpu-box:8000')
    fireEvent.click(
      within(savedField.closest('form') as HTMLFormElement).getByRole('button', { name: 'Remove' }),
    )
    await waitFor(() => expect(rows()[0]).toBe('vLLMVoice input · GPU serverNot chosen'))
    expect(api.setGpu).toHaveBeenLastCalledWith(null)
    const clearedField = screen.getByLabelText('GPU server address') as HTMLInputElement
    expect(clearedField.value).toBe('')
    expect(
      within(clearedField.closest('form') as HTMLFormElement).queryByRole('button', {
        name: 'Remove',
      }),
    ).toBeNull()
  })

  it('shows a failed save under the card and keeps the address', async () => {
    const { api } = fakeApi()
    api.setGpu.mockResolvedValueOnce({ ok: false, code: 'failed', error: 'timed out' })
    serve(api)
    const field = await screen.findByLabelText('GPU server address')
    fireEvent.change(field, { target: { value: 'http://gpu-box:8000' } })
    fireEvent.click(
      within(field.closest('form') as HTMLFormElement).getByRole('button', { name: 'Save' }),
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t change the GPU server: timed out',
    )
    expect((screen.getByLabelText('GPU server address') as HTMLInputElement).value).toBe(
      'http://gpu-box:8000',
    )
  })

  it('offers Check again after the engines could not be read', async () => {
    const { api } = fakeApi()
    api.status.mockResolvedValueOnce({
      ok: false,
      code: 'offline',
      error: 'Maru Server is not connected.',
    })
    serve(api)
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Couldn’t read the voice engines: Maru Server is not connected.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByRole('list', { name: 'Voice engines' })).toBeTruthy()
  })

  it('checks the engines again on request', async () => {
    const { api, change } = fakeApi()
    serve(api)
    await screen.findByRole('list', { name: 'Voice engines' })
    change({
      stt: [VLLM, WHISPER],
      tts: [{ ...SUPERTONIC, ready: true, reason: null }],
      gpuServer: null,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(rows()[2]).toBe('Supertonic 3Read aloud · Maru ServerReady'))
    expect(api.status).toHaveBeenCalledTimes(2)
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

  it('saves a Soniox key without enabling it, requires explicit allow toggle, and removes cleanly', async () => {
    const { api } = fakeApi({
      stt: [VLLM, { ...WHISPER, engine: 'mlx-audio' }, WHISPER, SONIOX],
      tts: [{ ...VLLM, engine: 'qwen3-tts' }, SUPERTONIC, SONIOX],
      gpuServer: null,
      api: { configured: false, enabled: false },
    })
    serve(api)
    await screen.findByRole('list', { name: 'Voice engines' })
    expect(rows()).toContain('Qwen3-ASR (mlx-audio)Voice input · Maru ServerReady')
    expect(rows()).toContain('Qwen3-TTSRead aloud · GPU serverNot chosen')
    expect(rows()).toContain('SonioxVoice input · APINot chosen')

    const allow = screen.getByRole('switch', { name: 'Allow Soniox API' }) as HTMLButtonElement
    expect(allow.disabled).toBe(true)

    const keyInput = screen.getByLabelText('Soniox API key') as HTMLInputElement
    keyInput.value = 'test-soniox-key-0042'
    fireEvent.input(keyInput)
    const keyForm = keyInput.closest('form') as HTMLFormElement
    fireEvent.click(within(keyForm).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByText('Key saved · ••••0042')).toBeTruthy())
    expect(api.setApi).toHaveBeenCalledWith({ apiKey: 'test-soniox-key-0042' })
    expect(allow.disabled).toBe(false)
    expect(allow.getAttribute('aria-checked')).toBe('false')
    expect(rows()).toContain('SonioxVoice input · APINot chosen')

    fireEvent.click(allow)
    await waitFor(() => expect(rows()).toContain('SonioxVoice input · APIReady'))
    expect(api.setApi).toHaveBeenLastCalledWith({ enabled: true })

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByText('No key saved')).toBeTruthy())
    expect(api.setApi).toHaveBeenLastCalledWith({ apiKey: null })
    expect(rows()).toContain('SonioxVoice input · APINot chosen')
  })

  it('hides the Soniox API card when the server does not advertise voice.api.set', async () => {
    const { api } = fakeApi()
    serve(api, ['hello', 'app.version', 'voice.status', 'voice.tts.open', 'voice.gpu.set'])
    await screen.findByRole('list', { name: 'Voice engines' })
    expect(screen.queryByRole('switch', { name: 'Allow Soniox API' })).toBeNull()
  })
})
