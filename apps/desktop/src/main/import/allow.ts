import { lstat, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { ImportSourceId } from '../../shared/import.js'

/**
 * Copy of the server allowlist (spec 0041 §3). `allow.test.ts` reads the server
 * table and fails when this copy drifts. The desktop package cannot import the server.
 */
export interface AllowRule {
  readonly include: string
  readonly exclude?: readonly string[]
}

export const CLAUDE_CODE_ALLOW: readonly AllowRule[] = [
  { include: 'CLAUDE.md' },
  { include: 'projects/*/*.jsonl' },
  { include: 'projects/*/*/subagents/*.jsonl' },
  { include: 'projects/*/memory/*.md' },
  { include: 'skills/*/**', exclude: ['skills/synced/**'] },
  { include: 'commands/**/*.md' },
]

export const CODEX_ALLOW: readonly AllowRule[] = [
  { include: 'AGENTS.md' },
  { include: 'session_index.jsonl' },
  { include: 'sessions/*/*/*/rollout-*.jsonl' },
  { include: 'archived_sessions/rollout-*.jsonl' },
  { include: 'memories/**/*.md' },
  { include: 'skills/*/**', exclude: ['skills/.system/**'] },
  { include: 'prompts/*.md' },
]

export const GROK_BOT_ALLOW: readonly AllowRule[] = [
  { include: 'deleted-agents.json' },
  { include: 'agents/*/profile.json' },
  { include: 'workflows/*/**' },
]

export function allowFor(source: ImportSourceId): readonly AllowRule[] {
  if (source === 'claude-code') return CLAUDE_CODE_ALLOW
  if (source === 'codex') return CODEX_ALLOW
  return GROK_BOT_ALLOW
}

export function matchesAllowlist(relativePath: string, rules: readonly AllowRule[]): boolean {
  const normalized = relativePath.replaceAll('\\', '/')
  if (
    normalized.startsWith('/') ||
    normalized.split('/').some((part) => part.length === 0 || part === '.' || part === '..')
  ) {
    return false
  }
  for (const rule of rules) {
    if (!globMatch(rule.include, normalized)) continue
    const excluded = rule.exclude
    if (excluded !== undefined && excluded.some((pattern) => globMatch(pattern, normalized)))
      continue
    return true
  }
  return false
}

/** Regular files under `root` that match the allowlist. Symlinks are skipped. */
export async function listAllowlisted(
  root: string,
  rules: readonly AllowRule[],
): Promise<string[]> {
  const info = await lstat(root)
  if (info.isSymbolicLink() || !info.isDirectory()) return []
  const found: string[] = []
  await walk(root, root, rules, found)
  found.sort()
  return found
}

async function walk(
  root: string,
  dir: string,
  rules: readonly AllowRule[],
  found: string[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    const absolute = join(dir, entry.name)
    if (entry.isDirectory()) {
      await walk(root, absolute, rules, found)
      continue
    }
    if (!entry.isFile()) continue
    const info = await lstat(absolute)
    if (info.isSymbolicLink() || !info.isFile()) continue
    const relativePath = relativePosix(root, absolute)
    if (relativePath === null || !matchesAllowlist(relativePath, rules)) continue
    found.push(relativePath)
  }
}

function relativePosix(root: string, target: string): string | null {
  const rel = relative(root, target)
  if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) return null
  const posix = rel.split(sep).join('/')
  if (posix.split('/').some((part) => part.length === 0 || part === '.' || part === '..'))
    return null
  return posix
}

function globMatch(pattern: string, path: string): boolean {
  return matchParts(pattern.split('/'), path.split('/'))
}

function matchParts(pattern: readonly string[], parts: readonly string[]): boolean {
  if (pattern.length === 0) return parts.length === 0
  const head = pattern[0]
  if (head === undefined) return false
  const rest = pattern.slice(1)
  if (head === '**') {
    if (matchParts(rest, parts)) return true
    if (parts.length === 0) return false
    return matchParts(pattern, parts.slice(1))
  }
  const part = parts[0]
  if (part === undefined || !segmentMatch(head, part)) return false
  return matchParts(rest, parts.slice(1))
}

function segmentMatch(pattern: string, part: string): boolean {
  let expression = '^'
  for (const char of pattern) {
    if (char === '*') expression += '.*'
    else if ('\\.+^${}()|[]'.includes(char)) expression += `\\${char}`
    else expression += char
  }
  return new RegExp(`${expression}$`).test(part)
}
