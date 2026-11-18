/**
 * Shared pieces of the optional provider adapters: argument parsing, the
 * provider control channel a record declares, and the sync / watch loop that
 * drains Desktop's control inbox (work/jobs/<id>.control.json).
 */

import { existsSync } from 'node:fs'
import { controlPath, drainControlPending, emptyControlFile, writeControlFile } from '../scripts/control.mjs'
import { buildStartRecord } from '../scripts/job.mjs'
import { readJob, resolveJobsDir, writeJob } from '../scripts/record.mjs'

const TERMINAL = new Set(['done', 'failed', 'cancelled'])

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const args = [...argv]
  const command = args.shift() ?? 'help'
  /** @type {Record<string, string | boolean>} */
  const flags = {}
  while (args.length) {
    const flag = args.shift()
    if (!flag) break
    if (!flag.startsWith('--')) throw new Error(`unknown argument: ${flag}`)
    const key = flag.slice(2)
    const value = args.shift()
    if (value == null) throw new Error(`${flag} needs a value`)
    flags[key] = value
  }
  return { command, flags }
}

/**
 * @param {Record<string, string | boolean>} flags
 */
export function jobsDirFrom(flags) {
  return resolveJobsDir(typeof flags['jobs-dir'] === 'string' ? flags['jobs-dir'] : undefined)
}

/**
 * Reads the Worker record, or starts one that declares the provider channel.
 * The inbox file exists before Desktop can see the record: the Gateway only
 * lets clients rewrite files that already exist (`sessions.files.set`).
 *
 * @param {{
 *   jobsDir: string,
 *   id: string,
 *   start: Record<string, string | boolean>,
 *   control: { kind: 'provider', provider: 'cursor-cloud' | 'github', remoteId: string },
 *   capabilities: string[],
 * }} input
 */
export function ensureProviderRecord(input) {
  if (!existsSync(controlPath(input.jobsDir, input.id))) {
    writeControlFile(input.jobsDir, emptyControlFile(input.id))
  }
  let current
  try {
    current = readJob(input.jobsDir, input.id)
  } catch {
    current = buildStartRecord({ id: input.id, ...input.start })
  }
  return writeJob(input.jobsDir, {
    ...current,
    control: input.control,
    capabilities: input.capabilities,
  })
}

/**
 * Applies pending control requests with `handle`, which returns an error
 * message on failure. Unknown actions fail instead of hanging in the inbox.
 *
 * @param {string} jobsDir
 * @param {string} id
 * @param {Record<string, (req: Record<string, unknown>) => Promise<string | undefined>>} handlers
 */
export async function drainProviderControls(jobsDir, id, handlers) {
  const { handled } = await drainControlPending(jobsDir, id, async (req) => {
    const handler = handlers[String(req.action)]
    if (!handler) return { ...req, status: 'failed', error: `unsupported action ${String(req.action)}` }
    try {
      const error = await handler(req)
      return error ? { ...req, status: 'failed', error } : { ...req, status: 'done' }
    } catch (error) {
      return { ...req, status: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  })
  return handled
}

/**
 * Syncs until the Worker is terminal, so Desktop's follow-ups keep reaching
 * the provider while it runs. A follow-up can restart a finished cloud agent,
 * which the next pass picks up.
 *
 * @param {{
 *   sync: () => Promise<{ record: Record<string, unknown> }>,
 *   everyMs: number,
 *   waitMs?: (ms: number) => Promise<void>,
 *   maxPasses?: number,
 * }} input
 */
export async function watchUntilTerminal(input) {
  const waitMs = input.waitMs ?? sleep
  let result = await input.sync()
  for (let pass = 1; !TERMINAL.has(String(result.record.status)); pass += 1) {
    if (input.maxPasses !== undefined && pass >= input.maxPasses) break
    await waitMs(input.everyMs)
    result = await input.sync()
  }
  return result
}

/**
 * @param {Record<string, string | boolean>} flags
 */
export function everyMsFrom(flags) {
  const seconds = Number(flags.every ?? 30)
  if (!Number.isFinite(seconds) || seconds < 5) throw new Error('--every needs at least 5 seconds')
  return seconds * 1000
}

/**
 * @param {(argv: string[]) => Promise<number>} main
 * @param {string} name
 */
export function runIfEntry(main, name) {
  const entry = process.argv[1]?.replace(/\\/g, '/')
  if (!entry?.endsWith(`/adapters/${name}`)) return
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : err}\n`)
      process.exit(1)
    },
  )
}
