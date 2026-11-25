export const PROVIDER_MARK_IDS = [
  'claude',
  'openai',
  'codex',
  'github',
  'grok',
  'kiro',
  'auggie',
  'google',
  'gemini',
  'cursor',
  'openrouter',
  'compatible',
] as const

export type ProviderMarkId = (typeof PROVIDER_MARK_IDS)[number]

const MARK_FOR_PROVIDER: Readonly<Record<string, ProviderMarkId>> = {
  claude: 'claude',
  anthropic: 'claude',
  chatgpt: 'openai',
  openai: 'openai',
  codex: 'codex',
  copilot: 'github',
  grok: 'grok',
  xai: 'grok',
  kiro: 'kiro',
  auggie: 'auggie',
  google: 'google',
  gemini: 'gemini',
  antigravity: 'gemini',
  cursor: 'cursor',
  openrouter: 'openrouter',
  'openai-compatible': 'compatible',
}

export function providerMarkId(provider: string): ProviderMarkId {
  return MARK_FOR_PROVIDER[provider] ?? 'compatible'
}
