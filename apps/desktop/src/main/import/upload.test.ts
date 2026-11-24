import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventFrame, MethodName, Params, Result } from '@chaeyn/maru-protocol'
import type { ImportRunRequest } from '../../shared/import.js'
import { runComputerImport, type ComputerImportDeps } from './upload.js'

const TICKET = 'a'.repeat(43)
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('this computer upload', () => {
  it('does not call the server when Codex data is missing', async () => {
    const call = vi.fn()
    const result = await runComputerImport(
      deps(call),
      request({ dataPath: null, dryRun: true }),
      () => undefined,
    )
    expect(result).toEqual({ ok: false, error: 'Codex data was not found on this computer.' })
    expect(call).not.toHaveBeenCalled()
  })

  it('uploads the tar and runs the import on that ticket', async () => {
    const root = scratch()
    writeFileSync(join(root, 'AGENTS.md'), 'instructions\n')
    const calls: { method: string; params: unknown }[] = []
    const lines: string[] = []
    const call: ComputerImportDeps['call'] = async (method, params) => {
      calls.push({ method, params })
      if (method === 'import.upload.start') {
        return {
          ticket: TICKET,
          path: `/import/${TICKET}`,
          expiresAt: '2026-01-02T03:14:05.000Z',
        } as Result<typeof method>
      }
      if (method === 'import.run') {
        return { report: 'report', folder: 'import/codex-2026-01-02' } as Result<typeof method>
      }
      throw new Error(method)
    }
    const result = await runComputerImport(
      deps(call),
      request({ dataPath: root, dryRun: true }),
      (line) => lines.push(line),
    )
    expect(result).toEqual({
      ok: true,
      report: 'report',
      folder: 'import/codex-2026-01-02',
      done: false,
    })
    expect(lines[0]).toBe('Uploading…')
    expect(calls.map((call) => call.method)).toEqual(['import.upload.start', 'import.run'])
    expect(calls[1]?.params).toMatchObject({
      source: 'codex',
      bot: 'bot-test',
      device: `upload:${TICKET}`,
      dryRun: true,
    })
  })

  it('turns a conflict into the form flag', async () => {
    const root = scratch()
    writeFileSync(join(root, 'AGENTS.md'), 'instructions\n')
    const call: ComputerImportDeps['call'] = async (method) => {
      if (method === 'import.upload.start') {
        return {
          ticket: TICKET,
          path: `/import/${TICKET}`,
          expiresAt: '2026-01-02T03:14:05.000Z',
        } as Result<typeof method>
      }
      throw Object.assign(new Error('codex import is already running'), { code: 'conflict' })
    }
    const result = await runComputerImport(
      deps(call),
      request({ dataPath: root, dryRun: false }),
      () => undefined,
    )
    expect(result).toEqual({ ok: false, conflict: true })
  })
})

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), 'maru-upload-'))
  roots.push(root)
  mkdirSync(root, { recursive: true })
  return root
}

function request(patch: Pick<ImportRunRequest, 'dataPath' | 'dryRun'>): ImportRunRequest {
  return {
    source: 'codex',
    place: { kind: 'computer' },
    bot: 'bot-test',
    exportPath: null,
    bundlePath: null,
    dataPath: patch.dataPath,
    dryRun: patch.dryRun,
  }
}

function deps(
  call: <M extends MethodName>(method: M, params: Params<M>) => Promise<Result<M>>,
): ComputerImportDeps {
  return {
    call,
    onEvent: (listener) => {
      const frame = {
        event: 'import',
        seq: 1,
        data: { source: 'codex', stage: 'reading', done: 1, total: 1 },
      } as EventFrame
      listener(frame)
      return () => undefined
    },
    target: () => ({ url: 'ws://127.0.0.1:9', device: 'dev-test' }),
    sign: () => 'sig',
    headers: () => undefined,
    fetch: async (_url, init) => {
      await readBody(init.body)
      return new Response(JSON.stringify({ files: 1, bytes: 1 }), { status: 201 })
    },
    env: { HOME: scratch(), PATH: process.env.PATH ?? '' },
    platform: 'linux',
    now: () => Date.parse('2026-01-02T03:04:05.000Z'),
  }
}

async function readBody(body: RequestInit['body']): Promise<void> {
  if (!(body instanceof ReadableStream)) return
  const reader = body.getReader()
  for (;;) {
    const step = await reader.read()
    if (step.done) return
  }
}
