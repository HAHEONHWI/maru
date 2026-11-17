#!/usr/bin/env node
/**
 * Optional Cursor Cloud Agents adapter.
 * Uses the user's installed CLI; never embeds tokens.
 *
 *   node cursor-cloud.mjs sync --id <job-id> --agent-id <cloud-id> [--jobs-dir …]
 */

import { spawn } from 'node:child_process'
import { applyUpdate, buildStartRecord, runCommand } from '../scripts/job.mjs'
import { resolveJobsDir, writeJob, readJob } from '../scripts/record.mjs'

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
 * @param {string} text
 */
export function mapCloudStatus(text) {
  const lower = text.toLowerCase()
  if (/\b(failed|error)\b/.test(lower)) return 'failed'
  if (/\b(cancelled|canceled)\b/.test(lower)) return 'cancelled'
  if (/\b(done|completed|succeeded|finished)\b/.test(lower)) return 'done'
  if (/\b(queued|pending)\b/.test(lower)) return 'queued'
  if (/\b(waiting|blocked)\b/.test(lower)) return 'waiting'
  return 'running'
}

/**
 * @param {string} stdout
 */
export function parseCloudOutput(stdout) {
  const status = mapCloudStatus(stdout)
  const urlMatch = stdout.match(/https:\/\/cursor\.com\/agents\/[A-Za-z0-9_-]+/)
  return {
    status,
    progress: stdout.trim().split('\n').filter(Boolean).at(-1)?.slice(0, 500) ?? 'cloud agent',
    ...(urlMatch ? { url: urlMatch[0] } : {}),
  }
}

/**
 * @param {{
 *   flags: Record<string, string | boolean>,
 *   runCli?: (args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string }>,
 * }} options
 */
export async function syncCursorCloud(options) {
  const { flags } = options
  const id = String(flags.id ?? '')
  const agentId = String(flags['agent-id'] ?? '')
  if (!id || !agentId) throw new Error('sync needs --id and --agent-id')
  const jobsDir = resolveJobsDir(typeof flags['jobs-dir'] === 'string' ? flags['jobs-dir'] : undefined)

  const runCli =
    options.runCli ??
    (async (cliArgs) => {
      const bin = process.env.CURSOR_CLOUD_AGENT || 'cursor-agent'
      const child = spawn(bin, cliArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      child.stdout?.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk)
      })
      const code = await new Promise((resolve) => child.on('close', resolve))
      return { ok: code === 0, stdout, stderr }
    })

  let current
  try {
    current = readJob(jobsDir, id)
  } catch {
    current = writeJob(
      jobsDir,
      buildStartRecord({
        id,
        title: String(flags.title ?? `Cloud agent ${agentId}`),
        kind: 'cloud-agent',
        'where-kind': 'cloud',
        'where-label': 'cursor-cloud',
        status: 'running',
        progress: 'Syncing Cursor Cloud Agent',
      }),
    )
  }

  const result = await runCli(['cloud', 'status', '--id', agentId, '--json'])
  if (!result.ok && !result.stdout) {
    throw new Error(result.stderr || 'cursor cloud status failed')
  }
  const parsed = parseCloudOutput(result.stdout || result.stderr)
  /** @type {Record<string, string | boolean>} */
  const update = {
    status: parsed.status,
    progress: parsed.progress,
  }
  if (parsed.url) update.url = parsed.url

  if (parsed.status === 'done' || parsed.status === 'failed' || parsed.status === 'cancelled') {
    return runCommand({
      command: 'finish',
      flags: { id, ...update, 'jobs-dir': jobsDir },
    })
  }

  const record = writeJob(jobsDir, applyUpdate(current, update))
  return { ok: true, record }
}

async function main(argv = process.argv.slice(2)) {
  try {
    const parsed = parseArgs(argv)
    if (parsed.command !== 'sync') {
      process.stdout.write('usage: cursor-cloud.mjs sync --id <job-id> --agent-id <cloud-id>\n')
      return parsed.command === 'help' ? 0 : 1
    }
    const result = await syncCursorCloud(parsed)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry = process.argv[1]?.replace(/\\/g, '/')
if (entry?.endsWith('/cursor-cloud.mjs') || entry?.endsWith('/adapters/cursor-cloud.mjs')) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : err}\n`)
      process.exit(1)
    },
  )
}

export { main }
