import type { IpcMain } from 'electron'
import {
  HANDOFF_CHANNELS,
  parseHandoffAnswer,
  parseHandoffCountdown,
  parseHandoffHold,
  parseHandoffMode,
  parseHandoffUndo,
  type HandoffApi,
  type HandoffResult,
} from '../../shared/handoff'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): HandoffResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown): boolean {
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerHandoffIpc({
  ipc,
  service,
}: {
  ipc: IpcMainLike
  service: HandoffApi
}): () => void {
  ipc.handle(HANDOFF_CHANNELS.answer, (event, message: unknown, choice: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const answer = parseHandoffAnswer(message, choice)
    return answer ? service.answer(answer.message, answer.choice) : invalid('hand-off answer')
  })
  ipc.handle(HANDOFF_CHANNELS.undo, (event, message: unknown, bot: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const target = parseHandoffUndo(message, bot)
    return target ? service.undo(target.message, target.bot) : invalid('hand-off undo')
  })
  ipc.handle(HANDOFF_CHANNELS.hold, (event, message: unknown, hold: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const target = parseHandoffHold(message, hold)
    return target ? service.hold(target.message, target.hold) : invalid('hand-off hold')
  })
  ipc.handle(HANDOFF_CHANNELS.setCountdown, (event, bot: unknown, on: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const setting = parseHandoffCountdown(bot, on)
    return setting ? service.setCountdown(setting.bot, setting.on) : invalid('hand-off countdown')
  })
  ipc.handle(HANDOFF_CHANNELS.setMode, (event, bot: unknown, mode: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const setting = parseHandoffMode(bot, mode)
    return setting ? service.setMode(setting.bot, setting.mode) : invalid('hand-off mode')
  })
  return () => {
    for (const channel of Object.values(HANDOFF_CHANNELS)) ipc.removeHandler(channel)
  }
}
