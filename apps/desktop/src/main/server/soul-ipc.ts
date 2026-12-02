import type { IpcMain } from 'electron'
import { parseSoulTarget, SOUL_CHANNELS, type SoulApi, type SoulResult } from '../../shared/soul'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): SoulResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown): boolean {
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerSoulIpc({
  ipc,
  service,
}: {
  ipc: IpcMainLike
  service: SoulApi
}): () => void {
  ipc.handle(SOUL_CHANNELS.get, (_event, bot: unknown) =>
    typeof bot === 'string' && bot.length > 0 ? service.get(bot) : invalid('bot'),
  )
  ipc.handle(SOUL_CHANNELS.revert, (event, bot: unknown, change: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const target = parseSoulTarget(bot, change)
    return target ? service.revert(target.bot, target.change) : invalid('SOUL change')
  })
  ipc.handle(SOUL_CHANNELS.resolve, (event, bot: unknown, change: unknown, decision: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const target = parseSoulTarget(bot, change)
    if (!target || (decision !== 'approve' && decision !== 'deny')) return invalid('SOUL decision')
    return service.resolve(target.bot, target.change, decision)
  })
  return () => {
    for (const channel of Object.values(SOUL_CHANNELS)) ipc.removeHandler(channel)
  }
}
