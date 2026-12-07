import type { VoiceEngineState } from '@chaeyn/maru-protocol'
import type { VoiceApi } from '../../shared/voice'
import { isFake } from '../assistant/demoMode'
import { microphoneCapture, type VoiceCapture } from './capture'
import type { VoiceInputDeps } from './voiceInput'

type FakeVariant = 'ready' | 'unavailable'

const WHISPER: VoiceEngineState = {
  engine: 'whisper-cpp',
  backend: 'local',
  remote: false,
  ready: true,
  reason: null,
}

export const FAKE_TRANSCRIPT = 'Draft a short reply to the design review'

export function createFakeVoice(variant: FakeVariant): VoiceApi {
  const engine: VoiceEngineState =
    variant === 'ready' ? WHISPER : { ...WHISPER, ready: false, reason: 'not_installed' }
  return {
    status: async () => ({ ok: true, value: { stt: [engine] } }),
    open: async () => ({ ok: true, value: { session: 'fake-voice' } }),
    push: async () => ({ ok: true, value: null }),
    close: async () => ({ ok: true, value: { text: FAKE_TRANSCRIPT, engine: WHISPER.engine } }),
    cancel: async () => ({ ok: true, value: null }),
    microphone: async () => true,
  }
}

export const fakeCapture: VoiceCapture = {
  start: async () => ({ stop: async () => undefined }),
}

export function voiceInputDeps(): VoiceInputDeps | null {
  if (typeof window === 'undefined') return null
  const query = new URLSearchParams(window.location.search)
  if (isFake(query.get('fake'))) {
    const variant = query.get('fakeVoice') === 'unavailable' ? 'unavailable' : 'ready'
    return { api: createFakeVoice(variant), capture: fakeCapture }
  }
  const api = window.maru?.voice
  return api ? { api, capture: microphoneCapture } : null
}
