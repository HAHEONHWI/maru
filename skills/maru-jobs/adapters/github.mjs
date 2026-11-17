#!/usr/bin/env node
/**
 * Optional GitHub Actions / PR adapter using `gh` (existing user auth).
 *
 *   node github.mjs sync --id <job-id> --repo owner/name --run-id <id>
 *   node github.mjs sync --id <job-id> --repo owner/name --pr <number>
 */

import { spawn } from 'node:child_process'
import { applyUpdate, buildStartRecord, runCommand } from '../scripts/job.mjs'
import { readJob, resolveJobsDir, writeJob } from '../scripts/record.mjs'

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
 * @param {string} conclusion
 * @param {string} status
 */
export function mapGhRunStatus(status, conclusion) {
  const s = status.toLowerCase()
  const c = (conclusion || '').toLowerCase()
  if (s === 'queued' || s === 'pending' || s === 'requested' || s === 'waiting') return 'queued'
  if (s === 'in_progress' || s === 'running') return 'running'
  if (s === 'completed') {
    if (c === 'success') return 'done'
    if (c === 'cancelled') return 'cancelled'
    return 'failed'
  }
  return 'waiting'
}

/**
 * @param {unknown} raw
 */
export function parseGhRun(raw) {
  if (typeof raw !== 'object' || raw === null) throw new Error('invalid gh run json')
  const row = /** @type {Record<string, unknown>} */ (raw)
  const status = String(row.status ?? '')
  const conclusion = String(row.conclusion ?? '')
  const url = typeof row.url === 'string' ? row.url : typeof row.html_url === 'string' ? row.html_url : undefined
  return {
    status: mapGhRunStatus(status, conclusion),
    progress: `${status}${conclusion ? `/${conclusion}` : ''}`.slice(0, 500),
    ...(url ? { url } : {}),
  }
}

/**
 * @param {unknown} raw
 */
export function parseGhPr(raw) {
  if (typeof raw !== 'object' || raw === null) throw new Error('invalid gh pr json')
  const row = /** @type {Record<string, unknown>} */ (raw)
  const state = String(row.state ?? '').toLowerCase()
  const merged = row.merged === true || String(row.mergedAt ?? row.merged_at ?? '') !== ''
  const url = typeof row.url === 'string' ? row.url : undefined
  let status = 'waiting'
  if (merged || state === 'merged') status = 'done'
  else if (state === 'closed') status = 'cancelled'
  else if (state === 'open') status = 'waiting'
  return {
    status,
    progress: merged ? 'PR merged' : `PR ${state || 'open'}`,
    ...(url ? { prUrl: url, url } : {}),
  }
}

/**
 * @param {string[]} ghArgs
 */
async function defaultGh(ghArgs) {
  const child = spawn('gh', ghArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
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
}

/**
 * @param {{
 *   flags: Record<string, string | boolean>,
 *   runGh?: (args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string }>,
 * }} options
 */
export async function syncGithub(options) {
  const { flags } = options
  const id = String(flags.id ?? '')
  const repo = String(flags.repo ?? '')
  if (!id || !repo) throw new Error('sync needs --id and --repo')
  const runId = typeof flags['run-id'] === 'string' ? flags['run-id'] : ''
  const pr = typeof flags.pr === 'string' ? flags.pr : ''
  if (!runId && !pr) throw new Error('sync needs --run-id or --pr')

  const jobsDir = resolveJobsDir(typeof flags['jobs-dir'] === 'string' ? flags['jobs-dir'] : undefined)
  const runGh = options.runGh ?? defaultGh

  let current
  try {
    current = readJob(jobsDir, id)
  } catch {
    current = writeJob(
      jobsDir,
      buildStartRecord({
        id,
        title: String(flags.title ?? (pr ? `PR #${pr}` : `Actions ${runId}`)),
        kind: pr ? 'pr' : 'ci',
        'where-kind': 'cloud',
        'where-label': 'github',
        status: 'waiting',
        progress: 'Syncing GitHub',
      }),
    )
  }

  let parsed
  if (runId) {
    const result = await runGh([
      'run',
      'view',
      runId,
      '--repo',
      repo,
      '--json',
      'status,conclusion,url',
    ])
    if (!result.ok) throw new Error(result.stderr || 'gh run view failed')
    parsed = parseGhRun(JSON.parse(result.stdout))
  } else {
    const result = await runGh(['pr', 'view', pr, '--repo', repo, '--json', 'state,mergedAt,url'])
    if (!result.ok) throw new Error(result.stderr || 'gh pr view failed')
    parsed = parseGhPr(JSON.parse(result.stdout))
  }

  /** @type {Record<string, string | boolean>} */
  const update = {
    status: parsed.status,
    progress: parsed.progress,
  }
  if ('url' in parsed && parsed.url) update.url = parsed.url
  if ('prUrl' in parsed && parsed.prUrl) update['pr-url'] = parsed.prUrl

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
      process.stdout.write(
        'usage: github.mjs sync --id <job-id> --repo owner/name (--run-id <id>|--pr <n>)\n',
      )
      return parsed.command === 'help' ? 0 : 1
    }
    const result = await syncGithub(parsed)
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

const entry = process.argv[1]?.replace(/\\/g, '/')
if (entry?.endsWith('/github.mjs') || entry?.endsWith('/adapters/github.mjs')) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof Error ? err.message : err}\n`)
      process.exit(1)
    },
  )
}

export { main }
