import { describe, expect, it, vi } from 'vitest'
import { VOICE_PUSH_MAX_BYTES, VOICE_SESSION_MAX_BYTES } from '@chaeyn/maru-protocol'
import type { VoiceApi } from '../../shared/voice'
import type { VoiceCapture } from './capture'
import { createVoiceInput, type VoiceInputApi } from './voiceInput'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  const pushed: Uint8Array[] = []
  const waiting: (() => void)[] = []
  let onAudio: (chunk: Uint8Array) => void = () => undefined
  const api: VoiceInputApi = {
    status: async () => ({
      ok: true,
      value: {
        stt: [
          { engine: 'whisper-cpp', backend: 'local', remote: false, ready: true, reason: null },
        ],
      },
    }),
    microphone: async () => true,
    open: async () => ({ ok: true, value: { session: 'stt-1' } }),
    push: (_session, audio) => {
      pushed.push(audio.slice())
      return new Promise((resolve) => waiting.push(() => resolve({ ok: true, value: null })))
    },
    close: vi.fn<VoiceApi['close']>(async () => ({
      ok: true,
      value: { text: 'heard', engine: 'whisper-cpp' },
    })),
    cancel: async () => ({ ok: true, value: null }),
  }
  const capture: VoiceCapture = {
    start: async (listener) => {
      onAudio = listener
      return { stop: async () => undefined }
    },
  }
  const onTranscript = vi.fn()
  const voice = createVoiceInput({ api, capture }, vi.fn())
  voice.onTranscript(onTranscript)
  const answerPushes = async () => {
    while (waiting.length > 0) {
      waiting.shift()?.()
      await flush()
    }
  }
  return {
    voice,
    api,
    pushed,
    onTranscript,
    answerPushes,
    speak: (chunk: Uint8Array) => onAudio(chunk),
  }
}

function bytes(length: number, seed: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (index + seed) % 251)
}

function joined(chunks: readonly Uint8Array[]): number[] {
  return chunks.flatMap((chunk) => Array.from(chunk))
}

describe('voice input uploads', () => {
  it('sends audio in order, one push at a time, with at most 131,072 bytes in each', async () => {
    const { voice, pushed, speak, answerPushes } = setup()
    voice.toggle()
    await flush()
    const spoken = [bytes(8_192, 1), bytes(200_000, 2), bytes(8_192, 3), bytes(100, 4)]
    for (const chunk of spoken) speak(chunk)
    await answerPushes()
    expect(pushed.map((chunk) => chunk.byteLength)).toEqual([8_192, VOICE_PUSH_MAX_BYTES, 77_220])
    expect(pushed.every((chunk) => chunk.byteLength <= VOICE_PUSH_MAX_BYTES)).toBe(true)
    expect(joined(pushed)).toEqual(joined(spoken))
  })

  it('stops by itself after five minutes of audio and transcribes exactly that much', async () => {
    const { voice, api, pushed, speak, answerPushes, onTranscript } = setup()
    voice.toggle()
    await flush()
    const chunk = new Uint8Array(VOICE_PUSH_MAX_BYTES)
    for (
      let sent = 0;
      sent < VOICE_SESSION_MAX_BYTES + VOICE_PUSH_MAX_BYTES;
      sent += chunk.byteLength
    ) {
      speak(chunk)
    }
    expect(voice.getState().phase).toBe('transcribing')
    await answerPushes()
    await flush()
    expect(pushed.reduce((sum, item) => sum + item.byteLength, 0)).toBe(VOICE_SESSION_MAX_BYTES)
    expect(api.close).toHaveBeenCalledExactlyOnceWith('stt-1')
    expect(onTranscript).toHaveBeenCalledExactlyOnceWith('heard')
    expect(voice.getState().phase).toBe('idle')
  })
})
