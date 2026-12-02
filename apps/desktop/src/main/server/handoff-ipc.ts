import type { IpcMain } from 'electron'
import {
  HANDOFF_CHANNELS,
  parseHandoffAnswer,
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
  ipc.handle(HANDOFF_CHANNELS.setMode, (event, bot: unknown, mode: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const setting = parseHandoffMode(bot, mode)
    return setting ? service.setMode(setting.bot, setting.mode) : invalid('hand-off mode')
  })
  return () => {
    for (const channel of Object.values(HANDOFF_CHANNELS)) ipc.removeHandler(channel)
  }
}
