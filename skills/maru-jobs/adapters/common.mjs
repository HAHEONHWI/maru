#!/usr/bin/env node
/**
 * Shared pieces of the optional provider adapters: the daemon RPC client over
 * the Unix socket, the watch loop that drains `worker.inbox`, and argument
 * parsing. An adapter never writes a Worker record; the daemon is the only
 * writer, and the provider key stays in this process's environment.
 */

import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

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
 * @param {NodeJS.ProcessEnv} [env]
 */
export function socketPathFrom(env = process.env) {
  if (env.MARU_SOCKET) return env.MARU_SOCKET
  return join(env.MARU_HOME ?? join(homedir(), '.maru'), 'server.sock')
}

/**
 * One protocol call on the daemon's Unix socket, as the local owner.
 *
 * @param {string} [socketPath]
 * @returns {<T = any>(method: string, params: unknown) => Promise<T>}
 */
export function daemonCall(socketPath = socketPathFrom()) {
  let nextId = 0
  return (method, params) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify({ id: (nextId += 1), method, params })
      const req = request(
        {
          socketPath,
          path: '/rpc',
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        },
        (res) => {
          /** @type {Buffer[]} */
          const chunks = []
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
          res.on('end', () => {
            let frame
            try {
              frame = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            } catch {
              reject(new Error(`the daemon answered ${method} with non-JSON`))
              return
            }
            if (!frame || frame.ok !== true) {
              reject(new Error(frame?.error?.message ?? `the daemon refused ${method}`))
              return
            }
            resolve(frame.result)
          })
        },
      )
      req.on('error', (error) => {
        reject(new Error(`cannot reach the daemon: ${error.message}`))
      })
      req.end(body)
    })
}

/**
 * Applies the inbox, then mirrors the provider into the Worker, until the
 * Worker is terminal. The first pass reports before it waits, so a status
 * change lands as soon as the adapter starts.
 *
 * @param {{
 *   id: string,
 *   everyMs: number,
 *   poll: () => Promise<{ status: string, progress?: string, links?: unknown }>,
 *   call?: <T = any>(method: string, params: unknown) => Promise<T>,
 *   steer?: (text: string) => Promise<void>,
 *   stop?: () => Promise<void>,
 *   rerun?: () => Promise<void>,
 *   waitMs?: (ms: number) => Promise<void>,
 *   maxPasses?: number,
 * }} input
 */
export async function runAdapter(input) {
  const call = input.call ?? daemonCall()
  const waitMs = input.waitMs ?? sleep
  for (let pass = 1; ; pass += 1) {
    const { requests } = await call('worker.inbox', { id: input.id })
    /** @type {string | undefined} */
    let forced
    let stopped = false
    for (const request of requests ?? []) {
      const kind = String(request.kind)
      if (kind === 'stop') {
        try {
          await input.stop?.()
          stopped = true
        } catch (error) {
          await noteFailure(call, input.id, 'stop', error)
        }
        continue
      }
      const handler = kind === 'steer' ? input.steer : kind === 'rerun' ? input.rerun : undefined
      if (handler === undefined) continue
      try {
        await handler(request.text ?? '')
        if (kind === 'rerun') forced = 'running'
      } catch (error) {
        await noteFailure(call, input.id, kind, error)
      }
    }
    if (stopped) {
      await call('worker.finish', { id: input.id, key: randomUUID(), status: 'cancelled' })
      return
    }
    const state = await input.poll()
    const status = forced ?? state.status
    if (TERMINAL.has(status)) {
      const extra = {
        ...(state.progress === undefined ? {} : { progress: state.progress }),
        ...(state.links === undefined ? {} : { links: state.links }),
      }
      if (Object.keys(extra).length > 0) {
        await call('worker.update', { id: input.id, key: randomUUID(), ...extra })
      }
      await call('worker.finish', { id: input.id, key: randomUUID(), status })
      return
    }
    await call('worker.update', {
      id: input.id,
      key: randomUUID(),
      status,
      ...(state.progress === undefined ? {} : { progress: state.progress }),
      ...(state.links === undefined ? {} : { links: state.links }),
    })
    if (input.maxPasses !== undefined && pass >= input.maxPasses) return
    await waitMs(input.everyMs)
  }
}

/**
 * @param {<T = any>(method: string, params: unknown) => Promise<T>} call
 * @param {string} id
 * @param {string} kind
 * @param {unknown} error
 */
async function noteFailure(call, id, kind, error) {
  const message = error instanceof Error ? error.message : String(error)
  await call('worker.update', { id, key: randomUUID(), progress: `${kind} failed: ${message}`.slice(0, 500) })
}

/**
 * @param {Record<string, string | boolean>} flags
 */
export function everyMsFrom(flags) {
  const seconds = Number(flags.every ?? 30)
  if (!Number.isFinite(seconds) || seconds < 1) throw new Error('--every needs at least 1 second')
  return Math.round(seconds * 1000)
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

/**
 * A daemon that is gone is not a Worker failure: the next daemon reconciles the
 * row. Any other error exits non-zero, which the daemon records as `failed`.
 *
 * @param {unknown} error
 */
export function exitCodeOf(error) {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('cannot reach the daemon')) return 0
  process.stderr.write(`${message}\n`)
  return 1
}
