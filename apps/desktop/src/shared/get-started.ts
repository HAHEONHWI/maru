import { maruServerMovedText, type MaruServerStatus } from './connection'

export const GET_STARTED_FLOW_VERSION = 1

export const GET_STARTED_OUTCOMES = ['completed', 'dismissed'] as const

export type GetStartedOutcome = (typeof GET_STARTED_OUTCOMES)[number]

export interface GetStartedPrefs {
  readonly flowVersion: number
  readonly closedAt: number | null
  readonly outcome: GetStartedOutcome | null
}

export const GET_STARTED_OPEN: GetStartedPrefs = {
  flowVersion: GET_STARTED_FLOW_VERSION,
  closedAt: null,
  outcome: null,
}

export const GET_STARTED_UNSEEN: GetStartedPrefs = { flowVersion: 0, closedAt: null, outcome: null }

export function isGetStartedOutcome(value: unknown): value is GetStartedOutcome {
  return GET_STARTED_OUTCOMES.some((outcome) => outcome === value)
}

export function normalizeGetStarted(raw: unknown): GetStartedPrefs {
  if (typeof raw !== 'object' || raw === null) return GET_STARTED_UNSEEN
  const value = raw as Record<string, unknown>
  const outcome = isGetStartedOutcome(value.outcome) ? value.outcome : null
  const closedAt =
    typeof value.closedAt === 'number' && Number.isFinite(value.closedAt) && value.closedAt > 0
      ? value.closedAt
      : null
  if (closedAt === null && outcome === null) {
    return value.flowVersion === GET_STARTED_FLOW_VERSION ? GET_STARTED_OPEN : GET_STARTED_UNSEEN
  }
  return {
    flowVersion: GET_STARTED_FLOW_VERSION,
    closedAt: closedAt ?? 1,
    outcome: outcome ?? 'dismissed',
  }
}

export function firstGetStarted(alreadyPaired: boolean, now: number): GetStartedPrefs {
  return alreadyPaired ? closedGetStarted('completed', now) : GET_STARTED_OPEN
}

export function closedGetStarted(outcome: GetStartedOutcome, now: number): GetStartedPrefs {
  return { flowVersion: GET_STARTED_FLOW_VERSION, closedAt: now, outcome }
}

export const GET_STARTED_STEP_IDS = ['server', 'account', 'bot'] as const

export type GetStartedStepId = (typeof GET_STARTED_STEP_IDS)[number]

export type GetStartedStepState = 'done' | 'current' | 'waiting'

export interface GetStartedStep {
  readonly id: GetStartedStepId
  readonly state: GetStartedStepState
  readonly title: string
  readonly detail: string
}

export interface GetStartedAccount {
  readonly label: string
  readonly tone: 'ok' | 'warn' | 'muted'
}

export interface GetStartedInput {
  readonly server: MaruServerStatus
  readonly accounts: readonly GetStartedAccount[]
  readonly bots: number
}

function serverDetail(status: MaruServerStatus): string {
  switch (status.kind) {
    case 'connected':
      return 'Connected.'
    case 'connecting':
      return 'Connecting to Maru Server…'
    case 'reconnecting':
      return `Reconnecting to Maru Server. ${status.reason}`
    case 'refused':
      return status.reason
    case 'moved':
      return maruServerMovedText(status.moved)
    case 'off':
      return 'The main device holds your bots and conversations and keeps working when this app is closed.'
  }
}

function accountDetail(accounts: readonly GetStartedAccount[]): string {
  const ready = accounts.find((account) => account.tone === 'ok')
  if (ready) return `${ready.label} is ready.`
  const first = accounts[0]
  if (first) return `${first.label} is added. Finish signing in to use it.`
  return 'Sign in with a subscription you already pay for, or add an API key.'
}

export function getStartedSteps(input: GetStartedInput): GetStartedStep[] {
  const done: Record<GetStartedStepId, boolean> = {
    server: input.server.kind === 'connected',
    account: input.accounts.some((account) => account.tone === 'ok'),
    bot: input.bots > 0,
  }
  const titles: Record<GetStartedStepId, string> = {
    server: 'Choose where Maru lives',
    account: 'Connect a model account',
    bot: 'Create your first bot',
  }
  const details: Record<GetStartedStepId, string> = {
    server: serverDetail(input.server),
    account: accountDetail(input.accounts),
    bot:
      input.bots > 0
        ? 'Your bot is ready. Pick it in the sidebar.'
        : 'Start from a template, or from a blank bot.',
  }
  const current = GET_STARTED_STEP_IDS.find((id) => !done[id]) ?? null
  return GET_STARTED_STEP_IDS.map((id) => ({
    id,
    state: done[id] ? 'done' : id === current ? 'current' : 'waiting',
    title: titles[id],
    detail: details[id],
  }))
}

export function getStartedComplete(steps: readonly GetStartedStep[]): boolean {
  return steps.every((step) => step.state === 'done')
}

export function getStartedShown(prefs: GetStartedPrefs | null): boolean {
  return prefs !== null && prefs.closedAt === null
}
