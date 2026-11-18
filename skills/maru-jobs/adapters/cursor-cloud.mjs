#!/usr/bin/env node
/**
 * Optional Cursor Cloud Agents adapter (Cloud Agents API v1).
 * Uses the user's own API key from CURSOR_API_KEY; never writes it anywhere.
 *
 *   node cursor-cloud.mjs sync  --id <job-id> --agent-id <cloud-agent-id> [--title …] [--jobs-dir …]
 *   node cursor-cloud.mjs watch --id <job-id> --agent-id <cloud-agent-id> [--every 30]
 *
 * Each pass applies Desktop's follow-ups (steer) and stop requests from the
 * control inbox, then mirrors the agent's latest run into the Worker record.
 */

import { readableText } from '../scripts/launch.mjs'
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

const LIVE_RUN = new Set(['CREATING', 'RUNNING', 'WAITING_FOR_BACKGROUND_WORK'])

/**
 * @param {string} status Cloud Agents run status
 */
export function mapRunStatus(status) {
  switch (status) {
    case 'CREATING':
      return 'queued'
    case 'RUNNING':
    case 'WAITING_FOR_BACKGROUND_WORK':
      return 'running'
    case 'FINISHED':
      return 'done'
    case 'CANCELLED':
      return 'cancelled'
    case 'ERROR':
    case 'EXPIRED':
      return 'failed'
    default:
      return 'waiting'
  }
}

/**
 * @typedef {{ request(method: string, path: string, body?: unknown): Promise<any> }} CursorClient
 */

/**
 * @param {{ apiKey?: string, baseUrl?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {CursorClient}
 */
export function createCursorClient(options = {}) {
  const apiKey = options.apiKey ?? process.env.CURSOR_API_KEY ?? ''
  if (!apiKey) throw new Error('set CURSOR_API_KEY to your Cursor API key')
  const baseUrl = options.baseUrl ?? process.env.CURSOR_API_BASE ?? 'https://api.cursor.com'
  const fetchImpl = options.fetchImpl ?? fetch
  return {
    async request(method, path, body) {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${apiKey}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const text = await response.text()
      if (!response.ok) {
        // Error bodies are short JSON; never echo request headers.
        throw new Error(`Cursor API ${method} ${path} → ${response.status} ${text.slice(0, 200)}`)
      }
      return text ? JSON.parse(text) : {}
    },
  }
}

/**
 * @param {Record<string, any>} agent
 * @param {Record<string, any> | null} run
 */
export function summarizeCloudAgent(agent, run) {
  const runStatus = String(run?.status ?? '')
  const branches = Array.isArray(run?.git?.branches) ? run.git.branches : []
  const prUrl = branches.map((branch) => branch?.prUrl).find((url) => typeof url === 'string')
  const output = typeof run?.result === 'string' ? readableText(run.result) : ''
  return {
    status: run ? mapRunStatus(runStatus) : 'queued',
    progress: run ? `Cursor run ${runStatus.toLowerCase().replace(/_/g, ' ')}` : 'Waiting for the first run',
    live: LIVE_RUN.has(runStatus),
    runId: typeof run?.id === 'string' ? run.id : null,
    ...(output ? { output } : {}),
    ...(typeof agent.url === 'string' ? { url: agent.url } : {}),
    ...(prUrl ? { prUrl } : {}),
  }
}

/**
 * @param {CursorClient} client
 * @param {string} agentId
 */
async function readAgent(client, agentId) {
  const path = `/v1/agents/${encodeURIComponent(agentId)}`
  const agent = await client.request('GET', path)
  const runId = typeof agent.latestRunId === 'string' ? agent.latestRunId : ''
  const run = runId ? await client.request('GET', `${path}/runs/${encodeURIComponent(runId)}`) : null
  return summarizeCloudAgent(agent, run)
}

/**
 * @param {{ flags: Record<string, string | boolean>, client?: CursorClient }} options
 */
export async function syncCursorCloud(options) {
  const { flags } = options
  const id = String(flags.id ?? '')
  const agentId = String(flags['agent-id'] ?? '')
  if (!id || !agentId) throw new Error('sync needs --id and --agent-id')
  const jobsDir = jobsDirFrom(flags)
  const client = options.client ?? createCursorClient()
  const agentPath = `/v1/agents/${encodeURIComponent(agentId)}`

  let current = ensureProviderRecord({
    jobsDir,
    id,
    start: {
      title: String(flags.title ?? `Cloud agent ${agentId}`),
      kind: 'cloud-agent',
      'where-kind': 'cloud',
      'where-label': 'Cursor Cloud',
      status: 'queued',
      progress: 'Syncing Cursor Cloud Agent',
    },
    control: { kind: 'provider', provider: 'cursor-cloud', remoteId: agentId },
    capabilities: ['steer', 'stop'],
  })

  let summary = await readAgent(client, agentId)
  const handled = await drainProviderControls(jobsDir, id, {
    steer: async (req) => {
      const text = typeof req.text === 'string' ? req.text.trim() : ''
      if (!text) return 'empty follow-up'
      // A running turn takes the text as a steer; otherwise it starts a follow-up run.
      await client.request('POST', `${agentPath}/runs`, {
        prompt: { text },
        ...(summary.live ? { delivery: 'steer' } : {}),
      })
      return undefined
    },
    stop: async () => {
      if (!summary.live || !summary.runId) return 'nothing is running'
      await client.request('POST', `${agentPath}/runs/${encodeURIComponent(summary.runId)}/cancel`)
      return undefined
    },
  })
  if (handled > 0) summary = await readAgent(client, agentId)

  const links = { ...(current.links ?? {}) }
  if (summary.url) links.url = summary.url
  if (summary.prUrl) links.prUrl = summary.prUrl
  current = writeJob(jobsDir, {
    ...current,
    status: summary.status,
    progress: summary.progress,
    engine: 'cursor',
    ...(summary.output ? { output: summary.output } : {}),
    ...(Object.keys(links).length ? { links } : {}),
    capabilities: Object.keys(links).length ? ['steer', 'stop', 'open'] : ['steer', 'stop'],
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
        'usage: cursor-cloud.mjs sync|watch --id <job-id> --agent-id <cloud-agent-id> [--every 30]\n',
      )
      return parsed.command === 'help' ? 0 : 1
    }
    const client = createCursorClient()
    const sync = () => syncCursorCloud({ flags: parsed.flags, client })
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

runIfEntry(main, 'cursor-cloud.mjs')

export { main }
