import {
  isSshHost,
  PLACE_DEFAULTS,
  type HostTestResult,
  type WorkspaceCandidate,
  type WorkspacesSettings,
} from '../../shared/runs'
import { sameMachine } from './node-status'
import { describeSshFailure, sshOptions, sshProblemOf, type SshTarget } from './ssh'

/**
 * Where `skills/maru-jobs` registers Worker runs unless `MARU_RUNS_ROOT` says
 * otherwise. A location with this runs folder lists the Gateway host's
 * Workers, so Take control opens their tmux in a pane.
 */
export const WORKER_RUNS_ROOT = '~/.maru/runs'

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|::1?|::ffff:127(?:\.\d{1,3}){3})$/i

const MOBILE = /^(?:ios|ipados|android|watchos)/

export function isLoopback(host: string): boolean {
  return LOOPBACK.test(host.replace(/^\[|\]$/g, ''))
}

/** The host part of the Gateway URL, or null for this computer or an address ssh cannot use. */
export function gatewayHost(url: string | null, hostname: string): string | null {
  if (!url) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || isLoopback(host) || sameMachine(host, hostname)) return null
  return isSshHost(host) ? host : null
}

/** `me@box` and `BOX` name the same machine as `box`. */
function bareHost(host: string): string {
  return host.slice(host.lastIndexOf('@') + 1).toLowerCase()
}

interface NodeRow {
  readonly name: string
  readonly platform: string
  readonly remoteIp: string
  readonly paired: boolean
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

function parseNodes(payload: unknown): NodeRow[] {
  const nodes = (payload as { nodes?: unknown } | null)?.nodes
  if (!Array.isArray(nodes)) return []
  return nodes.flatMap((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return []
    const row = raw as Record<string, unknown>
    const name = text(row.displayName)
    if (!text(row.nodeId) || !name) return []
    return [
      {
        name,
        platform: text(row.platform).toLowerCase(),
        remoteIp: text(row.remoteIp),
        paired: row.paired === true,
      },
    ]
  })
}

/**
 * The address ssh is most likely to reach: the node's own address when the
 * Gateway reports one, else its name (a Mac answers to `<name>.local`).
 */
function nodeHost(node: NodeRow): string | null {
  if (node.remoteIp && isSshHost(node.remoteIp)) return node.remoteIp
  const slug = node.name
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9.-]/g, '')
  if (!slug) return null
  const mac = /mac|darwin/.test(node.platform) && !slug.endsWith('.local')
  const host = mac ? `${slug}.local` : slug
  return isSshHost(host) ? host : null
}

export interface CandidateInput {
  /** The connected Gateway's URL, if any. */
  readonly gatewayUrl: string | null
  /** The Gateway's `node.list` payload; null when it could not be read. */
  readonly nodes: unknown
  /** This computer's hostname. */
  readonly hostname: string
  readonly settings: WorkspacesSettings
}

/**
 * Machines worth adding as ssh locations: the Gateway host (where Workers
 * run their tmux) and other paired nodes. This computer is always a location,
 * and a host already listed is never suggested again.
 */
export function workspaceCandidates(input: CandidateInput): WorkspaceCandidate[] {
  const taken = new Set(input.settings.remotes.map((remote) => bareHost(remote.host)))
  const result: WorkspaceCandidate[] = []
  const add = (candidate: WorkspaceCandidate) => {
    const key = bareHost(candidate.suggested.host)
    if (taken.has(key)) return
    taken.add(key)
    result.push(candidate)
  }
  const session = PLACE_DEFAULTS.ssh.session
  const gateway = gatewayHost(input.gatewayUrl, input.hostname)
  if (gateway) {
    add({
      source: 'gateway',
      label: gateway,
      detail: 'Runs your Gateway. Workers start their terminals here.',
      suggested: { host: gateway, session, root: WORKER_RUNS_ROOT },
    })
  }
  for (const node of parseNodes(input.nodes)) {
    if (!node.paired || sameMachine(node.name, input.hostname)) continue
    // Phones and tablets pair as nodes but do not run sshd or tmux.
    if (MOBILE.test(node.platform)) continue
    // A node on the Gateway's own machine is the Gateway host, covered above.
    if (node.remoteIp && isLoopback(node.remoteIp)) continue
    const host = nodeHost(node)
    if (!host || sameMachine(host, input.hostname)) continue
    add({
      source: 'node',
      label: node.name,
      detail: 'Paired with your Gateway as a node.',
      suggested: { host, session, root: WORKER_RUNS_ROOT },
    })
  }
  return result
}

export interface SshRunResult {
  /** Null when ssh could not start. */
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

export type SshRunner = (args: readonly string[]) => Promise<SshRunResult>

/** Asks the login shell there, so tmux is looked up on the same PATH runs use. */
const PROBE = 'command -v tmux >/dev/null 2>&1 && echo maru-tmux=1 || echo maru-tmux=0'

/**
 * One BatchMode login with the user's ssh config and agent. Maru never sees
 * or stores a key or password; a login that would prompt fails instead.
 */
export async function testSshHost(target: SshTarget, run: SshRunner): Promise<HostTestResult> {
  if (!isSshHost(target.host)) {
    return {
      ok: false,
      problem: 'unknown-host',
      reason: 'Enter an ssh host or alias, such as home-server or me@home-server.',
    }
  }
  const result = await run([...sshOptions(target), target.host, PROBE])
  if (!result.timedOut && result.code === 0) {
    return { ok: true, tmux: result.stdout.includes('maru-tmux=1') }
  }
  if (!result.timedOut && result.code === null) {
    return { ok: false, problem: 'no-ssh', reason: 'Could not start ssh. Is OpenSSH installed?' }
  }
  const code = result.timedOut ? null : result.code
  const problem = sshProblemOf(code, result.stderr)
  const reason = describeSshFailure(target.host, code, result.stderr)
  return { ok: false, problem: problem === 'remote' ? 'other' : problem, reason }
}
