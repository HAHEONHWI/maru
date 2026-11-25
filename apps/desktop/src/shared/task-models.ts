import {
  chainEntry,
  parse,
  taskPatch,
  type Account,
  type ChainEntry,
  type TaskModels,
  type TaskPatch,
  type TaskTierName,
} from '@chaeyn/maru-protocol'

export const TASK_MODEL_CHANNELS = {
  snapshot: 'task-models:snapshot',
  update: 'task-models:update',
  updateImage: 'task-models:update-image',
  changed: 'task-models:changed',
} as const

export const TASK_ROWS: readonly {
  tier: TaskTierName
  title: string
  description: string
}[] = [
  {
    tier: 'default',
    title: 'Default model',
    description: 'The model for a new chat. The last model you pick in a chat becomes this one.',
  },
  {
    tier: 'fast',
    title: 'Fast',
    description: 'Side work: summaries, titles, memory, and check-in triage.',
  },
  {
    tier: 'standard',
    title: 'Standard',
    description: 'Workers and subagents that do not name a model.',
  },
  {
    tier: 'deep',
    title: 'Deep',
    description: 'Hard reasoning, planning, judging, and synthesis.',
  },
  {
    tier: 'visual',
    title: 'Visual',
    description: 'Images, screenshots, and pages when the current model cannot see them.',
  },
]

export const TASK_MODEL_WARNING = 'This account is gone. Turns use the default model.'

export type TaskProviderIcon = 'providerClaude' | 'providerChatgpt' | 'providerApiKey'

export type TaskModelChoice = {
  account: string
  model: string
  name: string
  efforts: string[]
  images: boolean
  icon: TaskProviderIcon
  accountLabel: string
  status?: 'current' | 'legacy'
  isNew?: boolean
}

export type TaskModelsView = {
  tasks: TaskModels
  choices: TaskModelChoice[]
  accounts: string[]
}

export type TaskModelsSnapshot =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'offline'; view: TaskModelsView | null }
  | { state: 'ready'; view: TaskModelsView }
  | { state: 'failed'; error: string }

export type TaskModelsResult = { ok: true } | { ok: false; error: string }

export type TaskModelsApi = {
  snapshot(): Promise<TaskModelsSnapshot>
  update(patch: TaskPatch): Promise<TaskModelsResult>
  updateImage(image: ChainEntry | null): Promise<TaskModelsResult>
  onChange(listener: (snapshot: TaskModelsSnapshot) => void): () => void
}

export function emptyTaskModels(): TaskModels {
  const tier = (followChat: boolean) => ({
    model: null,
    effort: null,
    chain: [],
    source: 'auto' as const,
    change: null,
    followChat,
  })
  return {
    default: tier(true),
    fast: tier(false),
    standard: tier(false),
    deep: tier(false),
    visual: tier(false),
    imageTool: false,
  }
}

export function taskMenuId(entry: { account: string; model: string }): string {
  return `${entry.account}\t${entry.model}`
}

export function parseTaskMenuId(id: string): { account: string; model: string } | null {
  const at = id.indexOf('\t')
  if (at <= 0 || at === id.length - 1) return null
  return { account: id.slice(0, at), model: id.slice(at + 1) }
}

export function taskProviderIcon(account: Account): TaskProviderIcon {
  if (account.kind === 'chatgpt') return 'providerChatgpt'
  if (account.kind === 'subscription') {
    if (account.engine === 'claude') return 'providerClaude'
    if (account.engine === 'codex') return 'providerChatgpt'
    return 'providerApiKey'
  }
  if (account.provider === 'anthropic') return 'providerClaude'
  if (account.provider === 'openai') return 'providerChatgpt'
  return 'providerApiKey'
}

export function parseTaskPatch(raw: unknown): TaskPatch | null {
  const parsed = parse(taskPatch, raw)
  return parsed.ok ? parsed.value : null
}

/** `undefined` means the value is not a chain entry or null. */
export function parseTaskImage(raw: unknown): ChainEntry | null | undefined {
  if (raw === null) return null
  const parsed = parse(chainEntry, raw)
  return parsed.ok ? parsed.value : undefined
}
