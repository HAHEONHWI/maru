import type { IpcMain } from 'electron'
import { LINUX_DESKTOP_CHANNELS, type LinuxDesktopResult } from '../../shared/linux-desktop'
import type { LinuxDesktopService } from './linux-desktop'

const BOT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export function registerLinuxDesktopIpc(deps: {
  ipc: IpcMainLike
  service: LinuxDesktopService
}): () => void {
  const guard =
    (run: (bot: string) => Promise<LinuxDesktopResult>) =>
    async (_event: unknown, raw: unknown): Promise<LinuxDesktopResult> => {
      if (typeof raw !== 'string' || !BOT_ID.test(raw))
        return { ok: false, error: 'Enter a bot id.' }
      return run(raw)
    }

  deps.ipc.handle(
    LINUX_DESKTOP_CHANNELS.view,
    guard((bot) => deps.service.view(bot)),
  )
  deps.ipc.handle(
    LINUX_DESKTOP_CHANNELS.takeover,
    guard((bot) => deps.service.takeover(bot)),
  )
  deps.ipc.handle(
    LINUX_DESKTOP_CHANNELS.handback,
    guard((bot) => deps.service.handback(bot)),
  )
  return () => {
    deps.ipc.removeHandler(LINUX_DESKTOP_CHANNELS.view)
    deps.ipc.removeHandler(LINUX_DESKTOP_CHANNELS.takeover)
    deps.ipc.removeHandler(LINUX_DESKTOP_CHANNELS.handback)
  }
}
