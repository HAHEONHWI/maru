import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { IMPORT_CHANNELS } from '../../shared/import.js'
import { registerImportIpc, type ImportDialogs, type ImportIpcDeps } from './ipc.js'
import type { ImportService } from './upload.js'

describe('import ipc', () => {
  it('does not write the skill when the save dialog is cancelled', async () => {
    const write = vi.fn()
    const service = fakeService()
    const { invoke, stop } = harness({
      service,
      writeFile: write,
      dialog: dialogs({ canceled: true }),
    })
    const result = await invoke(IMPORT_CHANNELS.saveSkill)
    expect(result).toEqual({ ok: false, cancelled: true })
    expect(write).not.toHaveBeenCalled()
    expect(service.exportSkillText).not.toHaveBeenCalled()
    stop()
  })

  it('writes the skill text from the server', async () => {
    const write = vi.fn()
    const service = fakeService()
    const { invoke, stop } = harness({
      service,
      writeFile: write,
      dialog: dialogs({ canceled: false, filePath: 'SKILL.md' }),
    })
    const result = await invoke(IMPORT_CHANNELS.saveSkill)
    expect(result).toEqual({ ok: true, path: 'SKILL.md' })
    expect(write).toHaveBeenCalledWith('SKILL.md', 'skill text')
    stop()
  })
})

function fakeService(): ImportService {
  return {
    run: vi.fn(async () => ({
      ok: true as const,
      report: '',
      folder: 'import/codex',
      done: false,
    })),
    exportSkillText: vi.fn(async () => ({ ok: true as const, text: 'skill text' })),
  }
}

function dialogs(save: { canceled: boolean; filePath?: string }): ImportDialogs {
  return {
    showSaveDialog: async () => save,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  }
}

function harness(input: Pick<ImportIpcDeps, 'service' | 'dialog' | 'writeFile'>): {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  stop: () => void
} {
  const handlers = new Map<string, Parameters<ImportIpcDeps['ipc']['handle']>[1]>()
  const ipc: ImportIpcDeps['ipc'] = {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    },
    removeHandler: (channel) => {
      handlers.delete(channel)
    },
  }
  const stop = registerImportIpc({
    ipc,
    service: input.service,
    dialog: input.dialog,
    getWindow: () => null,
    ...(input.writeFile === undefined ? {} : { writeFile: input.writeFile }),
  })
  return {
    stop,
    invoke: (channel, ...args) => {
      const handler = handlers.get(channel)
      if (handler === undefined) throw new Error(`no handler ${channel}`)
      const event = {
        sender: { getType: () => 'window', isDestroyed: () => false, send: () => undefined },
      } as unknown as IpcMainInvokeEvent
      return Promise.resolve(handler(event, ...args))
    },
  }
}
