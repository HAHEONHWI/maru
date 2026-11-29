import type { IconName } from './icons'
import type { RunStep, StepStatus } from '../../shared/assistant'
import { t, type MessageKey } from '../i18n'

export type StepFace = {
  icon: IconName
  label: string
}

const QUERY_MAX = 48
const COMMAND_MAX = 80
const LABEL_MAX = 160
const RAW_MAX = 140

const SEARCH_TOOLS = new Set(['search', 'grep', 'rg', 'glob', 'web_search'])
const SHELL_TOOLS = new Set(['shell', 'bash', 'exec', 'command', 'process', 'exec_command'])
const COMMAND_LABELS = {
  running: { named: 'chat.step.runningCommand', unnamed: 'chat.step.runningACommand' },
  done: { named: 'chat.step.completedCommand', unnamed: 'chat.step.completedACommand' },
  error: { named: 'chat.step.failedCommand', unnamed: 'chat.step.failedACommand' },
} as const
const EDIT_TOOLS = new Set(['edit', 'apply_patch', 'notebookedit'])
const KNOWN_TOOLS = new Set([
  ...SEARCH_TOOLS,
  ...SHELL_TOOLS,
  ...EDIT_TOOLS,
  'connector_search',
  'history',
  'memory_search',
  'memory_get',
  'read',
  'write',
  'web_fetch',
  'browser',
  'connector_call',
  'worker',
  'sessions_spawn',
])

export function presentStep(step: Pick<RunStep, 'tool' | 'title' | 'input' | 'status'>): StepFace {
  const tool = normalizeTool(step.tool)
  const mcp = mcpFace(tool)
  if (mcp) return bound(mcp)
  const args = readArgs(step)
  if (args) {
    const labeled = labelFromArgs(tool, args, step.status)
    if (labeled) return bound(labeled)
  }
  const title = step.title.trim()
  if (title && !isRawOutput(title)) {
    const label =
      SHELL_TOOLS.has(tool) && step.status !== 'running' ? commandLabel(title, step.status) : title
    return bound({ icon: iconFor(tool), label })
  }
  return bound({ icon: iconFor(tool), label: genericLabel(tool, step.status) })
}

function bound(face: StepFace): StepFace {
  return { icon: face.icon, label: clip(face.label, LABEL_MAX) }
}

function normalizeTool(tool: string): string {
  const normalized = tool
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (normalized === 'websearch') return 'web_search'
  if (normalized === 'webfetch') return 'web_fetch'
  return normalized
}

function mcpFace(tool: string): StepFace | null {
  const parts = tool.split('__')
  if (parts[0] !== 'mcp' || parts.length < 3) return null
  const service = capitalize(parts[1] ?? '')
  const action = parts.slice(2).join(' ').replace(/[_-]+/g, ' ').trim()
  if (!service || !action) return null
  return { icon: 'bolt', label: `${service}: ${action}` }
}

function readArgs(step: { title: string; input: string | null }): Record<string, unknown> | null {
  const fromInput = parseObject(step.input)
  if (fromInput) return fromInput
  const trimmed = step.input?.trim() ?? ''
  if (trimmed === '' || trimmed === '{}') return parseObject(step.title)
  return null
}

function parseObject(value: string | null): Record<string, unknown> | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    if (Object.keys(parsed).length === 0) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

function labelFromArgs(
  tool: string,
  args: Record<string, unknown>,
  status: StepStatus,
): StepFace | null {
  const specific = specificLabel(tool, args, status)
  if (specific) return { icon: iconFor(tool), label: specific }
  const description = textArg(args, 'description')
  if (description && !isRawOutput(description)) return { icon: iconFor(tool), label: description }
  if (KNOWN_TOOLS.has(tool)) return { icon: iconFor(tool), label: genericLabel(tool, status) }
  return null
}

function specificLabel(
  tool: string,
  args: Record<string, unknown>,
  status: StepStatus,
): string | null {
  if (tool === 'connector_search') return searchLabel('chat.step.searchingConnectorsFor', args)
  if (SEARCH_TOOLS.has(tool)) return searchLabel('chat.step.searchingFor', args)
  if (tool === 'history') return searchLabel('chat.step.searchingHistoryFor', args)
  if (tool === 'memory_search' || tool === 'memory_get') {
    return searchLabel('chat.step.searchingMemoryFor', args) ?? memoryPathLabel(args)
  }
  if (SHELL_TOOLS.has(tool)) return shellLabel(tool, args, status)
  if (tool === 'read') return fileLabel('chat.step.readingName', args)
  if (tool === 'write') return fileLabel('chat.step.writingName', args)
  if (EDIT_TOOLS.has(tool)) return fileLabel('chat.step.editingName', args)
  if (tool === 'web_fetch') return fetchLabel(args)
  if (tool === 'browser') return browserLabel(args)
  if (tool === 'connector_call') return connectorLabel(args)
  if (tool === 'worker' || tool === 'sessions_spawn') return workerLabel(args)
  return null
}

function searchLabel(key: MessageKey, args: Record<string, unknown>): string | null {
  const query = textArg(args, 'query') ?? textArg(args, 'q') ?? textArg(args, 'pattern')
  if (!query) return null
  return t(key, { query: quoted(query) })
}

function memoryPathLabel(args: Record<string, unknown>): string | null {
  const path = textArg(args, 'path') ?? textArg(args, 'file')
  if (!path) return null
  return t('chat.step.searchingMemoryFor', { query: quoted(baseName(path)) })
}

function shellLabel(
  tool: string,
  args: Record<string, unknown>,
  status: StepStatus,
): string | null {
  const description = textArg(args, 'description')
  if (description && !isRawOutput(description)) {
    return status === 'running' ? description : commandLabel(description, status)
  }
  const command = commandOf(args)
  if (
    tool === 'process' &&
    textArg(args, 'action') === 'poll' &&
    !command &&
    status === 'running'
  ) {
    return t('chat.step.checkingCommand')
  }
  if (!command) return null
  const line = command.split('\n')[0]?.replace(/\s+/g, ' ').trim() ?? ''
  if (!line) return null
  return commandLabel(line, status)
}

function commandLabel(command: string, status: StepStatus): string {
  return t(COMMAND_LABELS[status].named, { command: clip(command, COMMAND_MAX) })
}

function fileLabel(key: MessageKey, args: Record<string, unknown>): string | null {
  const path = textArg(args, 'path') ?? textArg(args, 'file_path') ?? textArg(args, 'file')
  if (!path) return null
  return t(key, { name: baseName(path) })
}

function fetchLabel(args: Record<string, unknown>): string | null {
  const url = textArg(args, 'url') ?? textArg(args, 'uri')
  if (!url) return null
  return t('chat.step.readingName', { name: shortUrl(url) })
}

function browserLabel(args: Record<string, unknown>): string {
  const description = textArg(args, 'description')
  if (description && !isRawOutput(description)) return description
  const action = textArg(args, 'action') ?? ''
  if (/tab/i.test(action)) return t('chat.step.checkingTabs')
  return t('chat.step.usingBrowser')
}

function connectorLabel(args: Record<string, unknown>): string | null {
  const connection = textArg(args, 'connection')
  const toolName = textArg(args, 'tool')
  if (!connection && !toolName) return null
  const service = capitalize((connection ?? 'connector').split('/')[0] ?? 'connector')
  const action = (toolName ?? 'call').replace(/[_-]+/g, ' ')
  return `${service}: ${action}`
}

function workerLabel(args: Record<string, unknown>): string {
  const title = textArg(args, 'title') ?? textArg(args, 'label') ?? textArg(args, 'name')
  if (title && !isRawOutput(title)) return t('chat.step.startedWorkerNamed', { title })
  return t('chat.step.startedWorker')
}

function commandOf(args: Record<string, unknown>): string | null {
  for (const key of ['command', 'cmd', 'script']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value
    if (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => typeof item === 'string')
    ) {
      return value.join(' ')
    }
  }
  return null
}

function textArg(args: Record<string, unknown>, key: string): string | null {
  const value = args[key]
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function baseName(path: string): string {
  const trimmed = path.trim()
  if (trimmed.startsWith('skill:')) {
    const name = trimmed.slice('skill:'.length).trim()
    return name || 'skill'
  }
  const parts = trimmed.split(/[/\\]/).filter((part) => part.length > 0)
  return parts.at(-1) ?? trimmed
}

function shortUrl(value: string): string {
  try {
    const url = new URL(value)
    const path = url.pathname === '/' ? '' : url.pathname
    return clip(`${url.host}${path}`, 60)
  } catch {
    return clip(value, 60)
  }
}

function quoted(value: string): string {
  const inner = clip(value.replaceAll('"', "'").replace(/\s+/g, ' ').trim(), QUERY_MAX)
  return `"${inner}"`
}

function capitalize(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim()
  if (!words) return words
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function clip(value: string, max: number): string {
  const text = value.trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

function isRawOutput(value: string): boolean {
  const text = value.trim()
  if (!text || text.length > RAW_MAX) return true
  if (/^https?:\/\//i.test(text)) return true
  if (/^(?:\/|~\/|\.\/|[A-Za-z]:\\)/.test(text)) return true
  if (/PNG image data|JFIF|GIF89a|image data/i.test(text)) return true
  if (/artifact-[\w-]+\s+\d/.test(text)) return true
  if (/^Exit code\b/i.test(text)) return true
  return isJsonBlob(text)
}

function isJsonBlob(value: string): boolean {
  if (!value.startsWith('{') && !value.startsWith('[')) return false
  try {
    const parsed = JSON.parse(value) as unknown
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}

function iconFor(tool: string): IconName {
  if (tool.startsWith('mcp__') || tool === 'connector_call') return 'bolt'
  if (SEARCH_TOOLS.has(tool) || tool === 'connector_search') return 'search'
  if (tool === 'history' || tool === 'sessions_yield') return 'clock'
  if (tool === 'memory_search' || tool === 'memory_get') return 'chip'
  if (tool === 'read') return 'file'
  if (tool === 'write' || EDIT_TOOLS.has(tool)) return 'compose'
  if (tool === 'web_fetch') return 'globe'
  if (tool === 'worker' || tool === 'sessions_spawn') return 'subagents'
  return 'fileCode'
}

function genericLabel(tool: string, status: StepStatus): string {
  return t(SHELL_TOOLS.has(tool) ? COMMAND_LABELS[status].unnamed : genericKey(tool))
}

function genericKey(tool: string): MessageKey {
  if (SEARCH_TOOLS.has(tool)) return 'chat.step.searching'
  if (tool === 'connector_search') return 'chat.step.searchingConnectors'
  if (tool === 'history') return 'chat.step.searchingHistory'
  if (tool === 'memory_search' || tool === 'memory_get') return 'chat.step.searchingMemory'
  if (tool === 'read') return 'chat.step.readingFile'
  if (tool === 'write') return 'chat.step.writingFile'
  if (EDIT_TOOLS.has(tool)) return 'chat.step.editingFile'
  if (tool === 'web_fetch') return 'chat.step.readingPage'
  if (tool === 'browser') return 'chat.step.usingBrowser'
  if (tool === 'connector_call') return 'chat.step.callingConnector'
  if (tool === 'worker' || tool === 'sessions_spawn') return 'chat.step.startedWorker'
  return 'chat.thread.working'
}
