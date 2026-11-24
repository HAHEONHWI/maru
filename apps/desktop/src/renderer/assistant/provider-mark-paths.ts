export const PROVIDER_MARK_IDS = [
  'claude',
  'openai',
  'github',
  'grok',
  'kiro',
  'auggie',
  'google',
  'cursor',
  'openrouter',
  'compatible',
] as const

export type ProviderMarkId = (typeof PROVIDER_MARK_IDS)[number]

export const PROVIDER_MARK_PATHS: Readonly<Record<ProviderMarkId, string>> = {
  claude:
    'M10 1.2 11.6 7.1 17.6 4.8 13.4 10 17.6 15.2 11.6 12.9 10 18.8 8.4 12.9 2.4 15.2 6.6 10 2.4 4.8 8.4 7.1Z',
  openai:
    'M10 1.6 16.9 5.6 16.9 14.4 10 18.4 3.1 14.4 3.1 5.6Z M10 6.2 13.6 8.3 13.6 11.7 10 13.8 6.4 11.7 6.4 8.3Z',
  github:
    'M6.2 8.2C5 6.2 5.4 3.2 7.4 2.6 8.2 4 9 4.4 10 4.4s1.8-.4 2.6-1.8c2 0.6 2.4 3.6 1.2 5.6 1.8.6 2.6 2.4 2.4 4.2-.2 2.2-2 4.2-6.2 4.2s-6-2-6.2-4.2c-.2-1.8.6-3.6 2.4-4.2-1.2-2-0.8-5 1.2-5.6Z',
  grok: 'M4 3.2 10 9.2 16 3.2 16.8 4 10.8 10 16.8 16 16 16.8 10 10.8 4 16.8 3.2 16 9.2 10 3.2 4Z',
  kiro: 'M10 2 17 10 10 18 3 10Z',
  auggie: 'M10 2.2 18 17H2Z',
  google:
    'M10 2.2a7.8 7.8 0 1 0 5.4 13.4l-1.5-2.2A5.2 5.2 0 1 1 10 4.8a5 5 0 0 1 3.4 1.3L14.8 4A7.8 7.8 0 0 0 10 2.2z M10 8.2h6.4v3.2H10z',
  cursor: 'M4 2.4 4 16.2 8.2 12.2 12.4 17.6 14.6 16.2 10.4 10.8 15.6 10.4Z',
  openrouter: 'M4 3h3v6h6V6h3v3h-3v6h-3v-3H7v5H4Z',
  compatible:
    'M7.6 3.4a3.4 3.4 0 0 0 0 6.8h.8v2.2H11v2.2h2.4v-2.2h1.8V10.2H8.4V8.6a1.6 1.6 0 1 0-1.6-1.6 1.6 1.6 0 0 0 .2.8 3.4 3.4 0 0 0 .6-4.4z',
}

const MARK_FOR_PROVIDER: Readonly<Record<string, ProviderMarkId>> = {
  claude: 'claude',
  anthropic: 'claude',
  chatgpt: 'openai',
  openai: 'openai',
  codex: 'openai',
  copilot: 'github',
  grok: 'grok',
  xai: 'grok',
  kiro: 'kiro',
  auggie: 'auggie',
  google: 'google',
  antigravity: 'google',
  cursor: 'cursor',
  openrouter: 'openrouter',
  'openai-compatible': 'compatible',
}

export function providerMarkId(provider: string): ProviderMarkId {
  return MARK_FOR_PROVIDER[provider] ?? 'compatible'
}
