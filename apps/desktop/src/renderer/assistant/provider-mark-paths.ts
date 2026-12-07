export const PROVIDER_MARK_IDS = [
  'claude',
  'openai',
  'codex',
  'github',
  'grok',
  'kiro',
  'auggie',
  'qwen',
  'opencode',
  'pi',
  'google',
  'gemini',
  'grok-build',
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
  grok: 'grok-build',
  xai: 'grok',
  kiro: 'kiro',
  auggie: 'auggie',
  qwen: 'qwen',
  opencode: 'opencode',
  pi: 'pi',
  google: 'google',
  gemini: 'gemini',
  antigravity: 'gemini',
  openrouter: 'openrouter',
  'openai-compatible': 'compatible',
}

export function providerMarkId(provider: string): ProviderMarkId {
  return MARK_FOR_PROVIDER[provider] ?? 'compatible'
}
