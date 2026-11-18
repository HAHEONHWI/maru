#!/usr/bin/env node
/**
 * Optional GitHub Actions / PR adapter using `gh` (the user's existing auth).
 *
 *   node github.mjs sync  --id <job-id> --repo owner/name --run-id <id>
 *   node github.mjs sync  --id <job-id> --repo owner/name --pr <number>
 *   node github.mjs watch … [--every 30]
 *
 * Each pass applies Desktop's control requests from the inbox: rerun
 * (`gh run rerun`, failed jobs only when the run failed; for a PR, every failed
 * run on its head branch) and stop (`gh run cancel`, Actions runs only).
 */

import { spawn } from 'node:child_process'
import { writeJob } from '../scripts/record.mjs'
import {
  drainProviderControls,
  ensureProviderRecord,
  everyMsFrom,
  jobsDirFrom,
  parseArgs,
  runIfEntry,
  watchUntilTerminal,
} from './common.mjs'

export { parseArgs }

/**
 * @param {string} status
 * @param {string} conclusion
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
  const name = typeof row.workflowName === 'string' ? `${row.workflowName}: ` : ''
  return {
    status: mapGhRunStatus(status, conclusion),
    progress: `${name}${status}${conclusion ? `/${conclusion}` : ''}`.slice(0, 500),
    failed: status === 'completed' && conclusion !== 'success' && conclusion !== 'cancelled',
    ...(url ? { url } : {}),
  }
}

/**
 * Summarizes `statusCheckRollup` as "3 passed, 1 failed, 2 pending".
 *
 * @param {unknown} rollup
 */
export function summarizeChecks(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return ''
  const counts = { passed: 0, failed: 0, pending: 0 }
  for (const check of rollup) {
    const row = /** @type {Record<string, unknown>} */ (check ?? {})
    const outcome = String(row.conclusion ?? row.state ?? '').toUpperCase()
    const status = String(row.status ?? '').toUpperCase()
    if (status && status !== 'COMPLETED') counts.pending += 1
    else if (outcome === 'SUCCESS' || outcome === 'NEUTRAL' || outcome === 'SKIPPED') counts.passed += 1
    else if (outcome === 'PENDING' || outcome === 'EXPECTED' || outcome === '') counts.pending += 1
    else counts.failed += 1
  }
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${n} ${label}`)
    .join(', ')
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
  const checks = summarizeChecks(row.statusCheckRollup)
  let status = 'waiting'
  if (merged || state === 'merged') status = 'done'
  else if (state === 'closed') status = 'cancelled'
  return {
    status,
    progress: merged ? 'PR merged' : `PR ${state || 'open'}${checks ? ` · checks: ${checks}` : ''}`,
    headRefName: typeof row.headRefName === 'string' ? row.headRefName : '',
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
  const code = await new Promise((resolve) => {
    child.on('close', resolve)
    child.on('error', () => resolve(127))
  })
  return { ok: code === 0, stdout, stderr }
}

/**
 * @typedef {(args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string }>} RunGh
 */

/**
 * @param {RunGh} runGh
 * @param {string[]} args
 */
async function ghJson(runGh, args) {
  const result = await runGh(args)
  if (!result.ok) throw new Error(result.stderr.trim() || `gh ${args.slice(0, 2).join(' ')} failed`)
  return JSON.parse(result.stdout)
}

/**
 * @param {RunGh} runGh
 * @param {string[]} args
 */
async function ghAction(runGh, args) {
  const result = await runGh(args)
  return result.ok ? undefined : result.stderr.trim() || `gh ${args.slice(0, 2).join(' ')} failed`
}

/**
 * @param {{ flags: Record<string, string | boolean>, runGh?: RunGh }} options
 */
export async function syncGithub(options) {
  const { flags } = options
  const id = String(flags.id ?? '')
  const repo = String(flags.repo ?? '')
  if (!id || !repo) throw new Error('sync needs --id and --repo')
  const runId = typeof flags['run-id'] === 'string' ? flags['run-id'] : ''
  const pr = typeof flags.pr === 'string' ? flags.pr : ''
  if (!runId && !pr) throw new Error('sync needs --run-id or --pr')

  const jobsDir = jobsDirFrom(flags)
  const runGh = options.runGh ?? defaultGh
  const capabilities = runId ? ['rerun', 'stop'] : ['rerun']

  let current = ensureProviderRecord({
    jobsDir,
    id,
    start: {
      title: String(flags.title ?? (pr ? `PR #${pr}` : `Actions run ${runId}`)),
      kind: pr ? 'pr' : 'ci',
      'where-kind': 'cloud',
      'where-label': 'GitHub',
      status: 'waiting',
      progress: 'Syncing GitHub',
    },
    control: { kind: 'provider', provider: 'github', remoteId: `${repo}#${runId ? `run/${runId}` : `pr/${pr}`}` },
    capabilities,
  })

  const read = async () =>
    runId
      ? parseGhRun(
          await ghJson(runGh, ['run', 'view', runId, '--repo', repo, '--json', 'status,conclusion,url,workflowName']),
        )
      : parseGhPr(
          await ghJson(runGh, [
            'pr',
            'view',
            pr,
            '--repo',
            repo,
            '--json',
            'state,mergedAt,url,headRefName,statusCheckRollup',
          ]),
        )

  let parsed = await read()
  const handled = await drainProviderControls(jobsDir, id, {
    rerun: async () => {
      if (runId) {
        const failedOnly = 'failed' in parsed && parsed.failed ? ['--failed'] : []
        return ghAction(runGh, ['run', 'rerun', runId, '--repo', repo, ...failedOnly])
      }
      const head = 'headRefName' in parsed ? parsed.headRefName : ''
      if (!head) return 'the PR has no head branch'
      const runs = await ghJson(runGh, [
        'run',
        'list',
        '--repo',
        repo,
        '--branch',
        head,
        '--json',
        'databaseId,status,conclusion',
        '--limit',
        '20',
      ])
      const failed = (Array.isArray(runs) ? runs : []).filter(
        (run) => run?.status === 'completed' && run.conclusion !== 'success' && run.conclusion !== 'cancelled',
      )
      if (failed.length === 0) return 'no failed runs to re-run'
      for (const run of failed) {
        const error = await ghAction(runGh, ['run', 'rerun', String(run.databaseId), '--repo', repo, '--failed'])
        if (error) return error
      }
      return undefined
    },
    stop: async () => (runId ? ghAction(runGh, ['run', 'cancel', runId, '--repo', repo]) : 'a PR cannot be stopped'),
  })
  if (handled > 0) parsed = await read()

  const links = { ...(current.links ?? {}) }
  if ('url' in parsed && parsed.url) links.url = parsed.url
  if ('prUrl' in parsed && parsed.prUrl) links.prUrl = parsed.prUrl
  current = writeJob(jobsDir, {
    ...current,
    status: parsed.status,
    progress: parsed.progress,
    ...(Object.keys(links).length ? { links } : {}),
    capabilities: Object.keys(links).length ? [...capabilities, 'open'] : capabilities,
    updatedAt: new Date().toISOString(),
  })
  return { ok: true, record: current, handled }
}

/**
 * @param {string[]} argv
 */
async function main(argv) {
  try {
    const parsed = parseArgs(argv)
    if (parsed.command !== 'sync' && parsed.command !== 'watch') {
      process.stdout.write(
        'usage: github.mjs sync|watch --id <job-id> --repo owner/name (--run-id <id>|--pr <n>) [--every 30]\n',
      )
      return parsed.command === 'help' ? 0 : 1
    }
    const sync = () => syncGithub({ flags: parsed.flags })
    const result =
      parsed.command === 'watch'
        ? await watchUntilTerminal({ sync, everyMs: everyMsFrom(parsed.flags) })
        : await sync()
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

runIfEntry(main, 'github.mjs')

export { main }
