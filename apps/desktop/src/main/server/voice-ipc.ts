import type { IpcMain } from 'electron'
import {
  parseSpeechText,
  parseTtsVoice,
  parseVoiceAudio,
  parseVoiceExternal,
  parseVoiceSession,
  VOICE_CHANNELS,
  type VoiceApi,
  type VoiceResult,
} from '../../shared/voice'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

type WindowLike = {
  isDestroyed(): boolean
  webContents: { send?(channel: string, ...args: unknown[]): void }
}

const HANDLE_CHANNELS = [
  VOICE_CHANNELS.status,
  VOICE_CHANNELS.open,
  VOICE_CHANNELS.push,
  VOICE_CHANNELS.close,
  VOICE_CHANNELS.cancel,
  VOICE_CHANNELS.microphone,
  VOICE_CHANNELS.ttsOpen,
  VOICE_CHANNELS.ttsRead,
  VOICE_CHANNELS.ttsCancel,
  VOICE_CHANNELS.setExternal,
  VOICE_CHANNELS.install,
  VOICE_CHANNELS.setVoice,
] as const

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
  getWindow,
}: {
  ipc: IpcMainLike
  service: VoiceApi
  getWindow?: () => WindowLike | null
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
  ipc.handle(VOICE_CHANNELS.ttsOpen, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const text = parseSpeechText(raw)
    return text === null ? invalid('text') : service.ttsOpen(text)
  })
  ipc.handle(VOICE_CHANNELS.ttsRead, withSession(service.ttsRead))
  ipc.handle(VOICE_CHANNELS.ttsCancel, withSession(service.ttsCancel))
  ipc.handle(VOICE_CHANNELS.setExternal, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const input = parseVoiceExternal(raw)
    return input ? service.setExternal(input) : invalid('external server settings')
  })
  ipc.handle(VOICE_CHANNELS.install, (event) =>
    fromWindow(event.sender) ? service.install() : invalid('sender'),
  )
  ipc.handle(VOICE_CHANNELS.setVoice, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const voice = parseTtsVoice(raw)
    return voice ? service.setVoice(voice) : invalid('voice')
  })
  const stopPartial = service.onPartial?.((partial) => {
    const window = getWindow?.()
    if (window && !window.isDestroyed()) window.webContents.send?.(VOICE_CHANNELS.partial, partial)
  })
  return () => {
    stopPartial?.()
    for (const channel of HANDLE_CHANNELS) ipc.removeHandler(channel)
  }
}
