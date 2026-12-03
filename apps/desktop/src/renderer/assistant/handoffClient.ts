import type { HandoffRoute, RoutePart } from '@chaeyn/maru-protocol'
import type { HandoffApi, HandoffResult } from '../../shared/handoff'
import { isFake } from './demoMode'

function part(bot: string, name: string, topic: string, reason: string): RoutePart {
  return { bot, name, topic, reason, state: 'offered' }
}

export type FakeHandoffKind = 'one' | 'two' | 'auto'

export const FAKE_HANDOFF_ROUTES: Record<FakeHandoffKind, HandoffRoute> = {
  one: {
    message: 'fake-handoff-one',
    mode: 'ask',
    parts: [part('study', 'Study', 'essay outline', 'school work belongs to Study')],
  },
  two: {
    message: 'fake-handoff-two',
    mode: 'ask',
    parts: [
      part('research', 'Research', 'sleep papers', 'finding papers is Research’s job'),
      part('writing', 'Writing', 'blog draft', 'blog posts belong to Writing'),
    ],
  },
  auto: {
    message: 'fake-handoff-auto',
    mode: 'auto',
    parts: [
      {
        ...part('study', 'Study', 'physics feedback', 'school work belongs to Study'),
        state: 'handed',
        conversation: 'fake-study-main',
      },
    ],
  },
}

export function createFakeHandoffApi(
  seed: readonly HandoffRoute[] = Object.values(FAKE_HANDOFF_ROUTES),
): HandoffApi {
  const routes = new Map(seed.map((route) => [route.message, route]))
  const change = (
    message: string,
    next: (part: RoutePart) => RoutePart,
  ): Promise<HandoffResult<HandoffRoute>> => {
    const route = routes.get(message)
    if (!route) return Promise.resolve({ ok: false, code: 'failed', error: 'no such hand-off' })
    const updated = { ...route, parts: route.parts.map(next) }
    routes.set(message, updated)
    return Promise.resolve({ ok: true, value: updated })
  }
  return {
    answer: (message, choice) =>
      change(message, (part) =>
        part.state !== 'offered'
          ? part
          : choice === 'hand'
            ? { ...part, state: 'handed', conversation: `fake-${part.bot}-main` }
            : { ...part, state: 'kept' },
      ),
    undo: (message, bot) =>
      change(message, (part) =>
        part.bot === bot && part.state === 'handed' ? { ...part, state: 'undone' } : part,
      ),
    setMode: (_bot, mode) => Promise.resolve({ ok: true, value: mode }),
  }
}

let fake: HandoffApi | null = null
let override: HandoffApi | null = null

function fakeMode(): boolean {
  return (
    typeof window !== 'undefined' && isFake(new URLSearchParams(window.location.search).get('fake'))
  )
}

export function setHandoffApi(api: HandoffApi | null): void {
  override = api
}

export function getHandoffApi(): HandoffApi | null {
  if (override) return override
  if (fakeMode()) return (fake ??= createFakeHandoffApi())
  return window.maru?.handoff ?? null
}
