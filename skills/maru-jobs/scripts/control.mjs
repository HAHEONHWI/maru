/**
 * Worker control inbox helpers (work/jobs/<id>.control.json).
 * Launcher / adapters poll pending steer|stop|release requests from Desktop.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @param {string} jobsDir
 * @param {string} id
 */
export function controlPath(jobsDir, id) {
  return join(jobsDir, `${id}.control.json`)
}

/**
 * @param {string} workerId
 */
export function emptyControlFile(workerId) {
  return { version: 1, workerId, pending: [], processed: [] }
}

/**
 * @param {unknown} raw
 */
export function parseControlFile(raw) {
  if (typeof raw !== 'object' || raw === null) return null
  const value = /** @type {Record<string, unknown>} */ (raw)
  if (value.version !== 1) return null
  const workerId = typeof value.workerId === 'string' ? value.workerId : ''
  if (!workerId) return null
  const pending = Array.isArray(value.pending) ? value.pending : []
  const processed = Array.isArray(value.processed) ? value.processed : []
  return { version: 1, workerId, pending, processed }
}

/**
 * @param {string} jobsDir
 * @param {string} id
 */
export function readControlFile(jobsDir, id) {
  const path = controlPath(jobsDir, id)
  if (!existsSync(path)) return emptyControlFile(id)
  try {
    const parsed = parseControlFile(JSON.parse(readFileSync(path, 'utf8')))
    return parsed ?? emptyControlFile(id)
  } catch {
    return emptyControlFile(id)
  }
}

/**
 * @param {string} jobsDir
 * @param {object} file
 */
export function writeControlFile(jobsDir, file) {
  mkdirSync(jobsDir, { recursive: true, mode: 0o700 })
  const target = controlPath(jobsDir, String(file.workerId))
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, target)
}

/**
 * Drain pending requests. `handler` returns updated request (acked/done/failed).
 *
 * @param {string} jobsDir
 * @param {string} id
 * @param {(req: object) => Promise<object> | object} handler
 */
export async function drainControlPending(jobsDir, id, handler) {
  const file = readControlFile(jobsDir, id)
  if (!file.pending.length) return { handled: 0, file }
  /** @type {object[]} */
  const remaining = []
  /** @type {object[]} */
  const processed = [...file.processed]
  let handled = 0
  for (const req of file.pending) {
    if (!req || typeof req !== 'object') continue
    const result = await handler(req)
    handled += 1
    if (result && result.status === 'pending') remaining.push(result)
    else processed.push(result ?? { ...req, status: 'done' })
  }
  const next = { ...file, pending: remaining, processed: processed.slice(-50) }
  writeControlFile(jobsDir, next)
  return { handled, file: next }
}
