// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceEngineState } from '@chaeyn/maru-protocol'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import type { VoiceApi, VoiceStatus } from '../../shared/voice'
import { UiProvider } from '../assistant/ui'
import { VoiceSettings } from './VoiceSettings'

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

function fakeApi(
  initial: VoiceStatus = { stt: [VLLM, WHISPER], tts: [SUPERTONIC], gpuServer: null },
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
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter an address that starts with http:// or https://.',
    )
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(api.setGpu).not.toHaveBeenCalled()
  })

  it('saves an address, shows the new engine state, and removes it again', async () => {
    const { api } = fakeApi()
    serve(api)
    fireEvent.change(await screen.findByLabelText('GPU server address'), {
      target: { value: ' http://gpu-box:8000 ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(rows()[0]).toBe('vLLMVoice input · GPU serverReady'))
    expect(api.setGpu).toHaveBeenCalledExactlyOnceWith('http://gpu-box:8000')
    expect((screen.getByLabelText('GPU server address') as HTMLInputElement).value).toBe(
      'http://gpu-box:8000',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(rows()[0]).toBe('vLLMVoice input · GPU serverNot chosen'))
    expect(api.setGpu).toHaveBeenLastCalledWith(null)
    expect((screen.getByLabelText('GPU server address') as HTMLInputElement).value).toBe('')
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('shows a failed save under the card and keeps the address', async () => {
    const { api } = fakeApi()
    api.setGpu.mockResolvedValueOnce({ ok: false, code: 'failed', error: 'timed out' })
    serve(api)
    fireEvent.change(await screen.findByLabelText('GPU server address'), {
      target: { value: 'http://gpu-box:8000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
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
})
