import type { IpcMain } from 'electron'
import {
  parseVoiceAudio,
  parseVoiceSession,
  VOICE_CHANNELS,
  type VoiceApi,
  type VoiceResult,
} from '../../shared/voice'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): VoiceResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown): boolean {
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerVoiceIpc({
  ipc,
  service,
}: {
  ipc: IpcMainLike
  service: VoiceApi
}): () => void {
  const withSession =
    (call: (session: string) => Promise<VoiceResult<unknown>>) =>
    (event: { sender: unknown }, raw: unknown) => {
      if (!fromWindow(event.sender)) return invalid('sender')
      const session = parseVoiceSession(raw)
      return session ? call(session) : invalid('voice session')
    }
  ipc.handle(VOICE_CHANNELS.status, (event) =>
    fromWindow(event.sender) ? service.status() : invalid('sender'),
  )
  ipc.handle(VOICE_CHANNELS.open, (event) =>
    fromWindow(event.sender) ? service.open() : invalid('sender'),
  )
  ipc.handle(VOICE_CHANNELS.push, (event, rawSession: unknown, rawAudio: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const session = parseVoiceSession(rawSession)
    const audio = parseVoiceAudio(rawAudio)
    if (!session) return invalid('voice session')
    return audio ? service.push(session, audio) : invalid('audio')
  })
  ipc.handle(VOICE_CHANNELS.close, withSession(service.close))
  ipc.handle(VOICE_CHANNELS.cancel, withSession(service.cancel))
  ipc.handle(VOICE_CHANNELS.microphone, (event) =>
    fromWindow(event.sender) ? service.microphone() : false,
  )
  return () => {
    for (const channel of Object.values(VOICE_CHANNELS)) ipc.removeHandler(channel)
  }
}
