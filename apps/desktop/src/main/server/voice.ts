import { FeatureMissingError } from '@chaeyn/maru-protocol'
import type { VoiceApi, VoiceResult } from '../../shared/voice'
import type { ServerSettingsSource } from './settings'

export type VoiceSource = Pick<ServerSettingsSource, 'isConnected' | 'call'>

const OFFLINE = { ok: false, code: 'offline', error: 'Maru Server is not connected.' } as const

function failure(error: unknown): VoiceResult<never> {
  if (error instanceof FeatureMissingError) {
    return { ok: false, code: 'outdated', error: error.message, missing: error.missing }
  }
  return {
    ok: false,
    code: 'failed',
    error: error instanceof Error ? error.message : String(error),
  }
}

export function createVoiceService(
  source: VoiceSource,
  askMicrophone: () => Promise<boolean>,
): VoiceApi {
  const run = async <T>(work: () => Promise<T>): Promise<VoiceResult<T>> => {
    if (!source.isConnected()) return OFFLINE
    try {
      return { ok: true, value: await work() }
    } catch (error) {
      return failure(error)
    }
  }
  return {
    status: () => run(() => source.call('voice.status', {})),
    open: () => run(() => source.call('voice.stt.open', { language: null })),
    push: (session, audio) =>
      run(async () => {
        const encoded = Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength)
        await source.call('voice.stt.push', { session, audio: encoded.toString('base64') })
        return null
      }),
    close: (session) => run(() => source.call('voice.stt.close', { session })),
    cancel: (session) =>
      run(async () => {
        await source.call('voice.stt.cancel', { session })
        return null
      }),
    microphone: askMicrophone,
  }
}
