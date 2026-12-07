import type { VoiceEngineState } from '@chaeyn/maru-protocol'
import type { VoiceApi, VoiceStatus } from '../../shared/voice'
import { isFake } from '../assistant/demoMode'
import { microphoneCapture, type VoiceCapture } from './capture'
import type { ReadAloudDeps } from './readAloud'
import { webSpeechOutput } from './speaker'
import type { VoiceInputDeps } from './voiceInput'

type FakeVariant = 'ready' | 'unavailable'

const WHISPER: VoiceEngineState = {
  engine: 'whisper-cpp',
  backend: 'local',
  remote: false,
  ready: true,
  reason: null,
}

const SUPERTONIC: VoiceEngineState = { ...WHISPER, engine: 'supertonic' }

const FAKE_SPEECH_RATE = 24_000
const FAKE_SPEECH_PIECES = 30

export const FAKE_TRANSCRIPT = 'Draft a short reply to the design review'

export function createFakeVoice(variant: FakeVariant): VoiceApi {
  const missing = { ready: false, reason: 'not_installed' } as const
  let gpuServer: string | null = null
  let read = 0
  const status = (): VoiceStatus => ({
    stt: [
      {
        engine: 'vllm',
        backend: 'gpu-server',
        remote: true,
        ready: gpuServer !== null,
        reason: gpuServer === null ? 'not_chosen' : null,
      },
      variant === 'ready' ? WHISPER : { ...WHISPER, ...missing },
    ],
    tts: [variant === 'ready' ? SUPERTONIC : { ...SUPERTONIC, ...missing }],
    gpuServer,
  })
  return {
    status: async () => ({ ok: true, value: status() }),
    open: async () => ({ ok: true, value: { session: 'fake-voice' } }),
    push: async () => ({ ok: true, value: null }),
    close: async () => ({ ok: true, value: { text: FAKE_TRANSCRIPT, engine: WHISPER.engine } }),
    cancel: async () => ({ ok: true, value: null }),
    microphone: async () => true,
    ttsOpen: async () => {
      if (variant !== 'ready') {
        return { ok: false, code: 'failed', error: 'no text-to-speech engine is ready' }
      }
      read = 0
      return { ok: true, value: { session: 'fake-speech' } }
    },
    ttsRead: async () => {
      read += 1
      return {
        ok: true,
        value: {
          audio: new Uint8Array(FAKE_SPEECH_RATE * 4),
          rate: FAKE_SPEECH_RATE,
          done: read >= FAKE_SPEECH_PIECES,
        },
      }
    },
    ttsCancel: async () => ({ ok: true, value: null }),
    setGpu: async (url) => {
      gpuServer = url
      return { ok: true, value: status() }
    },
  }
}

export const fakeCapture: VoiceCapture = {
  start: async () => ({ stop: async () => undefined }),
}

function fakeVariant(): FakeVariant | null {
  if (typeof window === 'undefined') return null
  const query = new URLSearchParams(window.location.search)
  if (!isFake(query.get('fake'))) return null
  return query.get('fakeVoice') === 'unavailable' ? 'unavailable' : 'ready'
}

let fake: VoiceApi | null = null

export function voiceApi(): VoiceApi | null {
  const variant = fakeVariant()
  if (variant) return (fake ??= createFakeVoice(variant))
  return typeof window === 'undefined' ? null : (window.maru?.voice ?? null)
}

export function voiceInputDeps(): VoiceInputDeps | null {
  const api = voiceApi()
  return api ? { api, capture: fakeVariant() ? fakeCapture : microphoneCapture } : null
}

export function readAloudDeps(): ReadAloudDeps | null {
  const api = voiceApi()
  return api ? { api, output: webSpeechOutput } : null
}
