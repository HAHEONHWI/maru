import { randomUUID } from 'node:crypto'
import { desktopViewUrl, type LinuxDesktopResult } from '../../shared/linux-desktop'
import type { ServerSettingsSource } from './settings'

export type LinuxDesktopService = {
  view(bot: string): Promise<LinuxDesktopResult>
  takeover(bot: string): Promise<LinuxDesktopResult>
  handback(bot: string): Promise<LinuxDesktopResult>
}

export function createLinuxDesktopService(deps: {
  source: ServerSettingsSource
  newId?: () => string
}): LinuxDesktopService {
  const newId = deps.newId ?? (() => randomUUID())

  async function call(
    bot: string,
    name: 'view' | 'takeover' | 'handback',
  ): Promise<LinuxDesktopResult> {
    try {
      const result = await deps.source.call('desktop.call', {
        bot,
        name,
        key: newId(),
        arguments: {},
      })
      const url = name === 'view' ? desktopViewUrl(deps.source.url(), result.viewPath) : ''
      if (name === 'view' && url.length === 0 && result.ok) {
        return { ok: false, error: 'The stream is on the device.' }
      }
      return { ok: true, url, paused: result.paused }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Desktop view failed.' }
    }
  }

  return {
    view: (bot) => call(bot, 'view'),
    takeover: (bot) => call(bot, 'takeover'),
    handback: (bot) => call(bot, 'handback'),
  }
}
