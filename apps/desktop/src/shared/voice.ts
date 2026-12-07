import {
  METHODS,
  parse,
  VOICE_PUSH_MAX_BYTES,
  type FeatureMissing,
  type Params,
  type Result,
  type SttPartial,
  type SttTranscript,
} from '@chaeyn/maru-protocol'

export const VOICE_CHANNELS = {
  status: 'voice:status',
  open: 'voice:open',
  push: 'voice:push',
  close: 'voice:close',
  cancel: 'voice:cancel',
  microphone: 'voice:microphone',
  ttsOpen: 'voice:tts-open',
  ttsRead: 'voice:tts-read',
  ttsCancel: 'voice:tts-cancel',
  setGpu: 'voice:gpu-set',
  setApi: 'voice:api-set',
  partial: 'voice:partial',
} as const

export type VoiceStatus = Result<'voice.status'>

export type VoiceSpeech = { audio: Uint8Array; rate: number; done: boolean }

export type VoicePartial = SttPartial

export type VoiceApiSetInput = Params<'voice.api.set'>

export type VoiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'offline' | 'failed' | 'unspeakable'; error: string }
  | { ok: false; code: 'outdated'; error: string; missing: FeatureMissing }

export type VoiceApi = {
  status(): Promise<VoiceResult<VoiceStatus>>
  open(): Promise<VoiceResult<{ session: string }>>
  push(session: string, audio: Uint8Array): Promise<VoiceResult<null>>
  close(session: string): Promise<VoiceResult<SttTranscript>>
  cancel(session: string): Promise<VoiceResult<null>>
  microphone(): Promise<boolean>
  ttsOpen(text: string): Promise<VoiceResult<{ session: string }>>
  ttsRead(session: string): Promise<VoiceResult<VoiceSpeech>>
  ttsCancel(session: string): Promise<VoiceResult<null>>
  setGpu(url: string | null): Promise<VoiceResult<VoiceStatus>>
  setApi(input: VoiceApiSetInput): Promise<VoiceResult<VoiceStatus>>
  onPartial?(listener: (partial: VoicePartial) => void): () => void
}

export function parseVoiceSession(raw: unknown): string | null {
  const parsed = parse(METHODS['voice.stt.cancel'].params, { session: raw })
  return parsed.ok ? parsed.value.session : null
}

export function parseVoiceAudio(raw: unknown): Uint8Array | null {
  return raw instanceof Uint8Array && raw.byteLength > 0 && raw.byteLength <= VOICE_PUSH_MAX_BYTES
    ? raw
    : null
}

export function parseSpeechText(raw: unknown): string | null {
  const parsed = parse(METHODS['voice.tts.open'].params, { text: raw })
  return parsed.ok ? parsed.value.text : null
}

export function parseGpuAddress(raw: unknown): Params<'voice.gpu.set'> | null {
  const parsed = parse(METHODS['voice.gpu.set'].params, { url: raw })
  return parsed.ok ? parsed.value : null
}

export function parseVoiceApiSet(raw: unknown): VoiceApiSetInput | null {
  const parsed = parse(METHODS['voice.api.set'].params, raw)
  if (!parsed.ok) return null
  if (parsed.value.apiKey === undefined && parsed.value.enabled === undefined) return null
  return parsed.value
}
