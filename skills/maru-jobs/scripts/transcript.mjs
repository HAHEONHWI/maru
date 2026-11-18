/**
 * A Worker's conversation from what its agent writes, never from scrollback.
 * Claude Code keeps every session as JSONL under its config dir; the launcher
 * picks the session id, so it knows which file to read.
 */

import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { looksLikeSecret } from './record.mjs'

export const MAX_TURNS = 200
export const TURN_CHARS = 2000
const TITLE_CHARS = 200
const JSONL_TAIL_BYTES = 1024 * 1024
const CONTROL_CHARS = /[\x00-\x08\x0b-\x1f\x7f]/g

/**
 * Where Claude Code may keep its sessions. A `--bin` wrapper can set its own
 * `CLAUDE_CONFIG_DIR` that this process never sees, so the default dir is
 * searched too.
 *
 * @param {NodeJS.ProcessEnv} env
 */
function claudeProjectDirs(env) {
  const dirs = [env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude')].filter((dir) => typeof dir === 'string' && dir)
  return [...new Set(dirs)].map((dir) => join(dir, 'projects'))
}

/**
 * @param {string} cwd
 * @param {string} sessionId
 * @param {NodeJS.ProcessEnv} [env]
 */
export function claudeSessionPath(cwd, sessionId, env = process.env) {
  const roots = claudeProjectDirs(env)
  for (const projects of roots) {
    const expected = join(projects, cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`)
    if (existsSync(expected)) return expected
  }
  // The folder name is Claude Code's own encoding of the cwd; the session id is unique on its own.
  for (const projects of roots) {
    try {
      for (const folder of readdirSync(projects)) {
        const candidate = join(projects, folder, `${sessionId}.jsonl`)
        if (existsSync(candidate)) return candidate
      }
    } catch {
      // No projects dir yet: Claude Code has not written the session.
    }
  }
  return null
}

/** @param {string} path */
export function readJsonlTail(path) {
  let fd
  try {
    const { size } = statSync(path)
    const length = Math.min(size, JSONL_TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    fd = openSync(path, 'r')
    readSync(fd, buffer, 0, length, size - length)
    const text = buffer.toString('utf8')
    return length < size ? text.slice(text.indexOf('\n') + 1) : text
  } catch {
    return ''
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/**
 * @param {string} text
 * @param {number} max
 */
function clean(text, max) {
  const flat = text.replace(CONTROL_CHARS, ' ').trim()
  if (looksLikeSecret(flat)) return '[redacted]'
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** @param {unknown} value */
const str = (value) => (typeof value === 'string' ? value : '')

/**
 * One line naming what a Claude Code tool call did.
 *
 * @param {string} name
 * @param {Record<string, unknown>} input
 */
export function claudeToolTitle(name, input) {
  const file = str(input.file_path) || str(input.notebook_path)
  const detail =
    name === 'Bash'
      ? str(input.description) || str(input.command)
      : file
        ? basename(file)
        : str(input.pattern) ||
          str(input.url) ||
          str(input.query) ||
          str(input.description) ||
          str(input.prompt)
  const firstLine = detail.split('\n')[0] ?? ''
  return clean(firstLine ? `${name} ${firstLine}` : name, TITLE_CHARS)
}

/** Messages Claude Code adds around a turn that the person never typed. */
function isInjected(text) {
  return /^<(?:command-|local-command-|system-reminder|bash-)/.test(text) || text.startsWith('Caveat:')
}

/**
 * The person-readable conversation in a Claude Code session JSONL: prompts,
 * replies, and one row per tool call with its outcome. Newest MAX_TURNS kept.
 *
 * @param {string} jsonl
 * @returns {Array<{ kind: 'user' | 'assistant', text: string } | { kind: 'tool', tool: string, title: string, status?: 'done' | 'error' }>}
 */
export function claudeTranscript(jsonl) {
  /** @type {ReturnType<typeof claudeTranscript>} */
  const turns = []
  /** @type {Map<string, { kind: 'tool', tool: string, title: string, status?: 'done' | 'error' }>} */
  const tools = new Map()
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (!entry || entry.isMeta || entry.isSidechain) continue
    if (entry.type !== 'user' && entry.type !== 'assistant') continue
    const content = entry.message?.content
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    for (const block of blocks) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        const text = block.text.trim()
        if (!text || (entry.type === 'user' && isInjected(text))) continue
        turns.push({ kind: entry.type, text: clean(text, TURN_CHARS) })
      } else if (block?.type === 'tool_use' && typeof block.name === 'string') {
        const tool = block.name.replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64) || 'tool'
        const turn = { kind: /** @type {const} */ ('tool'), tool, title: claudeToolTitle(block.name, block.input ?? {}) }
        if (typeof block.id === 'string') tools.set(block.id, turn)
        turns.push(turn)
      } else if (block?.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        const turn = tools.get(block.tool_use_id)
        if (turn) turn.status = block.is_error ? 'error' : 'done'
      }
    }
  }
  return turns.slice(-MAX_TURNS)
}

/**
 * Whether Claude Code finished its latest turn: the last conversation row is
 * the assistant's reply with `stop_reason: "end_turn"` and nothing the person
 * or a tool sent came after it.
 *
 * @param {string} jsonl
 */
export function claudeTurnEnded(jsonl) {
  let ended = false
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (!entry || entry.isMeta || entry.isSidechain) continue
    if (entry.type === 'assistant') ended = entry.message?.stop_reason === 'end_turn'
    else if (entry.type === 'user') {
      const content = entry.message?.content
      const text = typeof content === 'string' ? content.trim() : ''
      if (!(text && isInjected(text))) ended = false
    }
  }
  return ended
}
