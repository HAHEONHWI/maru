import {
  METHODS,
  parse,
  VOICE_PUSH_MAX_BYTES,
  type FeatureMissing,
  type Result,
  type SttTranscript,
} from '@chaeyn/maru-protocol'

export const VOICE_CHANNELS = {
  status: 'voice:status',
  open: 'voice:open',
  push: 'voice:push',
  close: 'voice:close',
  cancel: 'voice:cancel',
  microphone: 'voice:microphone',
} as const

export type VoiceStatus = Result<'voice.status'>

export type VoiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'offline' | 'failed'; error: string }
  | { ok: false; code: 'outdated'; error: string; missing: FeatureMissing }

export type VoiceApi = {
  status(): Promise<VoiceResult<VoiceStatus>>
  open(): Promise<VoiceResult<{ session: string }>>
  push(session: string, audio: Uint8Array): Promise<VoiceResult<null>>
  close(session: string): Promise<VoiceResult<SttTranscript>>
  cancel(session: string): Promise<VoiceResult<null>>
  microphone(): Promise<boolean>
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
