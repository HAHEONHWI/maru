/**
 * Programmatic CLI (tests / in-process). User-facing entry: `npm run cleanup`
 * → `scripts/maru-cleanup.mjs` (same ADR 0008 rules, plain Node).
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CLEANUP_DEFAULTS, type CleanupSettings } from '../../shared/cleanup'
import { applyCleanup } from './apply'
import { expandHome, scanCleanup } from './scan'

function argValue(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const apply = argv.includes('--apply')
  const maxAgeDays = Number(argValue(argv, '--max-age-days') ?? CLEANUP_DEFAULTS.maxAgeDays)
  const runsRoot = expandHome(argValue(argv, '--runs-root') ?? join(homedir(), '.maru', 'runs'))
  const repos: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const next = argv[i + 1]
    if (argv[i] === '--repo' && next) {
      repos.push(next)
      i += 1
    }
  }
  const settings: CleanupSettings = {
    ...CLEANUP_DEFAULTS,
    maxAgeDays:
      Number.isInteger(maxAgeDays) && maxAgeDays > 0 ? maxAgeDays : CLEANUP_DEFAULTS.maxAgeDays,
    worktreeRoots: repos,
  }

  const plan = await scanCleanup({
    runsRoot,
    worktreeRoots: settings.worktreeRoots.map((root) => expandHome(root)),
    settings,
  })

  process.stdout.write(
    `Scanned ${plan.items.length} item(s). Reclaimable ${formatBytes(plan.reclaimableBytes)}; refused ${formatBytes(plan.refusedBytes)}.\n`,
  )
  for (const item of plan.items) {
    const flag = item.refuse ? `REFUSE(${item.refuse})` : 'ok'
    process.stdout.write(
      `  [${flag}] ${item.kind} ${item.path}  ${formatBytes(item.bytes)}  ${item.detail}\n`,
    )
  }

  if (!apply) {
    process.stdout.write('Dry-run only. Pass --apply to delete items marked ok.\n')
    return 0
  }

  const ids = plan.items.filter((item) => item.refuse === null).map((item) => item.id)
  const result = await applyCleanup(plan, plan.scannedAt, ids)
  if (!result.ok) {
    process.stderr.write(`${result.reason}\n`)
    return 1
  }
  process.stdout.write(`Removed ${result.removed.length} item(s), ${formatBytes(result.bytes)}.\n`)
  return 0
}
