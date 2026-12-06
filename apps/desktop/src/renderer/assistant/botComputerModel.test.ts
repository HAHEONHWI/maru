import { afterEach, describe, expect, it } from 'vitest'
import type { WorkerView } from '@chaeyn/maru-jobs'
import type { Agent, Message, Run, RunStep } from '../../shared/assistant'
import {
  botComputerStore,
  classifyComputerTool,
  isComputerActive,
  resolveBotComputer,
} from './botComputerModel'

const agent: Agent = {
  id: 'test-bot',
  name: 'Test Bot',
  emoji: null,
  title: null,
  isDefault: false,
  status: 'idle',
  unread: 0,
  activity: null,
}

function step(tool: string, input: string | null = null): RunStep {
  return {
    id: `step-${tool}`,
    tool,
    title: `${tool} step`,
    status: 'running',
    startedAt: 1_000,
    endedAt: null,
    input,
    output: null,
  }
}

function run(steps: RunStep[], state: Run['state'] = 'running'): Run {
  return {
    runId: 'run-1',
    sessionKey: 'agent:test-bot:main',
    agentId: agent.id,
    state,
    startedAt: 1_000,
    endedAt: null,
    progress: null,
    draft: '',
    error: null,
    steps,
  }
}

const worker: WorkerView = {
  version: 1,
  id: 'w1',
  title: 'Refactor parser',
  kind: 'local-agent',
  where: { kind: 'node', label: 'test-box' },
  status: 'running',
  startedAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:01:00.000Z',
  source: 'record',
  stale: false,
  capabilities: ['steer', 'takeControl', 'release'],
}

const screenshot: Message = {
  id: 'm1',
  role: 'assistant',
  text: '',
  timestamp: 2_000,
  attachments: [
    { name: 'shot.png', mimeType: 'image/png', size: 10, url: 'data:image/png;base64,AA' },
  ],
  error: false,
  tool: null,
}

describe('classifyComputerTool', () => {
  it('maps computer, browser, and exec tools and ignores the rest', () => {
    expect(classifyComputerTool('browser')).toBe('browser')
    expect(classifyComputerTool('mcp__playwright__browser_navigate')).toBe('browser')
    expect(classifyComputerTool('computer.screenshot')).toBe('desktop')
    expect(classifyComputerTool('exec')).toBe('terminal')
    expect(classifyComputerTool('memory_search')).toBeNull()
  })
})

describe('isComputerActive', () => {
  it('is off for an idle bot with no computer work', () => {
    expect(isComputerActive(agent, [run([step('read')])], [])).toBe(false)
  })

  it('turns on for a running computer step, a live worker, or a browsing activity', () => {
    expect(isComputerActive(agent, [run([step('browser')])], [])).toBe(true)
    expect(isComputerActive(agent, [run([step('browser')], 'done')], [])).toBe(false)
    expect(isComputerActive(agent, [], [worker])).toBe(true)
    expect(isComputerActive(agent, [], [{ ...worker, stale: true }])).toBe(false)
    expect(
      isComputerActive({ ...agent, status: 'working', activity: 'Browsing docs' }, [], []),
    ).toBe(true)
  })
})

describe('resolveBotComputer', () => {
  const base = {
    agent,
    runs: [] as Run[],
    messages: null,
    workers: [] as WorkerView[],
    workerId: null,
  }

  it('shows the running browser step with its URL and the latest bot screenshot', () => {
    const computer = resolveBotComputer({
      ...base,
      runs: [run([step('browser', '{"url":"https://example.com/docs"}')])],
      messages: [screenshot],
    })
    expect(computer).toMatchObject({
      source: 'tool',
      kind: 'browser',
      live: true,
      where: 'example.com',
      url: 'https://example.com/docs',
      imageUrl: 'data:image/png;base64,AA',
    })
  })

  it('does not use images the user sent as the screen', () => {
    const computer = resolveBotComputer({
      ...base,
      runs: [run([step('exec')])],
      messages: [{ ...screenshot, role: 'user' }],
    })
    expect(computer).toMatchObject({ source: 'tool', kind: 'terminal', imageUrl: null })
  })

  it('opens the worker the user picked, even over a running tool step', () => {
    const computer = resolveBotComputer({
      ...base,
      runs: [run([step('browser')])],
      workers: [worker],
      workerId: 'w1',
    })
    expect(computer).toMatchObject({ source: 'worker', worker: { id: 'w1' } })
  })

  it('falls back to a live worker, then to the last computer step marked not live', () => {
    expect(resolveBotComputer({ ...base, workers: [worker] })).toMatchObject({ source: 'worker' })
    expect(resolveBotComputer({ ...base, runs: [run([step('computer')], 'done')] })).toMatchObject({
      source: 'tool',
      kind: 'desktop',
      live: false,
    })
    expect(resolveBotComputer(base)).toBeNull()
  })
})

describe('botComputerStore', () => {
  afterEach(() => botComputerStore.reset())

  it('moves status → preview → takeover, and Esc-style exit returns to preview', () => {
    expect(botComputerStore.get().view).toBeNull()
    botComputerStore.togglePreview('test-bot')
    expect(botComputerStore.get().view).toEqual({
      agentId: 'test-bot',
      level: 'preview',
      focus: { kind: 'computer' },
    })
    botComputerStore.open('test-bot', 'takeover', { kind: 'worker', workerId: 'w1' })
    expect(botComputerStore.get().view?.level).toBe('takeover')
    botComputerStore.exitTakeover()
    expect(botComputerStore.get().view).toEqual({
      agentId: 'test-bot',
      level: 'preview',
      focus: { kind: 'worker', workerId: 'w1' },
    })
    botComputerStore.togglePreview('test-bot')
    expect(botComputerStore.get().view).toBeNull()
  })

  it("closes a bot's pane and forgets its Workers when the conversation leaves that bot", () => {
    botComputerStore.reportWorkers('test-bot', [])
    botComputerStore.reportWorkers('other-bot', [])
    botComputerStore.open('test-bot', 'preview', { kind: 'workers' })
    botComputerStore.leave('test-bot')
    expect(botComputerStore.get().view).toBeNull()
    expect(Object.keys(botComputerStore.get().workers)).toEqual(['other-bot'])
  })

  it('keeps team Workers views separate from a member bot computer view', () => {
    botComputerStore.open('chief', 'preview', { kind: 'workers' }, 'team-1')
    expect(botComputerStore.get().view).toEqual({
      agentId: 'chief',
      teamId: 'team-1',
      level: 'preview',
      focus: { kind: 'workers' },
    })
    botComputerStore.leave('chief')
    expect(botComputerStore.get().view?.teamId).toBe('team-1')
    botComputerStore.leaveTeam('other-team')
    expect(botComputerStore.get().view?.teamId).toBe('team-1')
    botComputerStore.leaveTeam('team-1')
    expect(botComputerStore.get().view).toBeNull()
  })
})
