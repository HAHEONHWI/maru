import { t, type MessageKey } from './i18n'

export type BotTemplateView = {
  readonly id: string
  readonly name: string
  readonly role: string
  readonly description: string
  readonly starter: string
}

export const BOT_TEMPLATE_ID = /^[a-z0-9-]{1,32}$/

export function isBotTemplateId(value: unknown): value is string {
  return typeof value === 'string' && BOT_TEMPLATE_ID.test(value)
}

const TEMPLATE_TEXT: Readonly<Record<string, { name: MessageKey; description: MessageKey }>> = {
  assistant: {
    name: 'sidebar.template.assistant.name',
    description: 'sidebar.template.assistant.description',
  },
  coder: { name: 'sidebar.template.coder.name', description: 'sidebar.template.coder.description' },
  researcher: {
    name: 'sidebar.template.researcher.name',
    description: 'sidebar.template.researcher.description',
  },
  briefer: {
    name: 'sidebar.template.briefer.name',
    description: 'sidebar.template.briefer.description',
  },
  writer: {
    name: 'sidebar.template.writer.name',
    description: 'sidebar.template.writer.description',
  },
}

export function botTemplateText(template: Pick<BotTemplateView, 'id' | 'name' | 'description'>): {
  name: string
  description: string
} {
  const keys = Object.hasOwn(TEMPLATE_TEXT, template.id) ? TEMPLATE_TEXT[template.id] : undefined
  if (!keys) return { name: template.name, description: template.description }
  return { name: t(keys.name), description: t(keys.description) }
}

export const SAMPLE_BOT_TEMPLATES: readonly BotTemplateView[] = [
  {
    id: 'assistant',
    name: 'Assistant',
    role: 'Personal assistant',
    description:
      'Answers questions, keeps track of what you ask for, and hands larger jobs to Workers.',
    starter: 'What can you do for me on this machine?',
  },
  {
    id: 'coder',
    name: 'Coder',
    role: 'Coding lead',
    description:
      'Plans code changes, runs agent CLIs as Workers on your devices, and reports the patch.',
    starter: 'Look at the repository in my workspace and tell me how its checks are run.',
  },
  {
    id: 'researcher',
    name: 'Researcher',
    role: 'Research',
    description: 'Finds sources, compares them, and writes a short answer with links.',
    starter: 'Compare the options for a topic I will name, with sources.',
  },
]
