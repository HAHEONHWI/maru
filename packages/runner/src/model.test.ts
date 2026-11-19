import { describe, expect, it } from 'vitest'
import {
  NOTIFY_DEFAULTS,
  parseBotId,
  parseGatewaySessionKey,
  parseRunId,
  parseSessionKey,
  parseWorkspacesSettings,
  runName,
  sessionKey,
} from './model.js'

describe('parseRunId', () => {
  it.each([
    '20261115-1800-prompt',
    '20261115-1800-a',
    '20261115-1800-fix-ci-2',
    'gateway-settings',
    'approvals.aborted-1619',
    'Upper_case',
    `a${'b'.repeat(127)}`,
  ])('accepts %s', (raw) => {
    expect(parseRunId(raw)).toBe(raw)
  })

  it.each([
    ['empty', ''],
    ['leading dash', '-t'],
    ['leading dot', '.hidden'],
    ['path traversal', '20261115-1800-x/../../etc'],
    ['dot segment', '..'],
    ['too long', `a${'b'.repeat(128)}`],
    ['shell syntax', 'x$(id)'],
    ['tmux target syntax', 'maru:x'],
    ['trailing newline', '20261115-1800-prompt\n'],
    ['space', '20261115-1800-a b'],
  ])('rejects %s', (_name, raw) => {
    expect(parseRunId(raw)).toBeNull()
  })

  it.each([undefined, null, 42, {}, ['20261115-1800-prompt']])('rejects non-string %j', (raw) => {
    expect(parseRunId(raw)).toBeNull()
  })
})

describe('runName', () => {
  it('is the slug after the timestamp, or the whole key without one', () => {
    const dated = parseRunId('20261115-1800-fix-ci')
    const bare = parseRunId('remote-runs')
    expect(dated && runName(dated)).toBe('fix-ci')
    expect(bare && runName(bare)).toBe('remote-runs')
  })
})

describe('parseWorkspacesSettings', () => {
  const valid = {
    local: { session: 'maru-runs', root: '~/.maru/runs' },
    remotes: [{ host: 'test-box', session: 'maru', root: '~/dev/maru-runs' }],
    defaultLocation: 'ssh:test-box',
  }

  it('accepts this computer and remote hosts, trimmed', () => {
    expect(
      parseWorkspacesSettings({
        ...valid,
        remotes: [{ host: ' me@test-box ', session: 'maru', root: '~/dev/maru-runs' }],
        defaultLocation: 'ssh:me@test-box',
      }),
    ).toEqual({
      ...valid,
      remotes: [{ host: 'me@test-box', session: 'maru', root: '~/dev/maru-runs' }],
      defaultLocation: 'ssh:me@test-box',
      ...NOTIFY_DEFAULTS,
    })
  })

  it('falls back to this computer when the default host is not listed', () => {
    expect(parseWorkspacesSettings({ ...valid, defaultLocation: 'ssh:other' })).toMatchObject({
      defaultLocation: 'local',
    })
  })

  it('defaults notify on and accepts a default bot id', () => {
    expect(parseWorkspacesSettings(valid)).toMatchObject(NOTIFY_DEFAULTS)
    expect(
      parseWorkspacesSettings({
        ...valid,
        notifyRunComplete: false,
        defaultNotifyBotId: 'chief',
      }),
    ).toMatchObject({ notifyRunComplete: false, defaultNotifyBotId: 'chief' })
  })

  it('rejects a bad default bot id', () => {
    expect(typeof parseWorkspacesSettings({ ...valid, defaultNotifyBotId: 'bad id' })).toBe(
      'string',
    )
  })

  const remote = valid.remotes[0]
  it.each([
    ['an ssh option as host', { ...valid, remotes: [{ ...remote, host: '-oProxyCommand=sh' }] }],
    ['a host with spaces', { ...valid, remotes: [{ ...remote, host: 'test-box ls' }] }],
    ['an empty host', { ...valid, remotes: [{ ...remote, host: '' }] }],
    ['a host listed twice', { ...valid, remotes: [remote, remote] }],
    ['a session with a colon', { ...valid, local: { ...valid.local, session: 'maru:1' } }],
    [
      'a session with a dot, which tmux renames',
      { ...valid, local: { ...valid.local, session: 'maru.runs' } },
    ],
    ['a relative root', { ...valid, remotes: [{ ...remote, root: 'dev/runs' }] }],
    ['a root with a newline', { ...valid, local: { ...valid.local, root: '/srv/runs\nrm' } }],
    ['no remotes list', { ...valid, remotes: undefined }],
  ])('rejects %s', (_name, raw) => {
    expect(typeof parseWorkspacesSettings(raw)).toBe('string')
  })
})

describe('gateway session and bot ids', () => {
  it('accepts agent session keys and bot ids', () => {
    expect(parseGatewaySessionKey('agent:chief:main')).toBe('agent:chief:main')
    expect(parseGatewaySessionKey('agent:brief:cron:morning')).toBe('agent:brief:cron:morning')
    expect(parseBotId('chief')).toBe('chief')
  })

  it('rejects unsafe keys', () => {
    expect(parseGatewaySessionKey('chief:main')).toBeNull()
    expect(parseGatewaySessionKey('agent:chief: main')).toBeNull()
    expect(parseBotId('chief main')).toBeNull()
  })
})

describe('session keys', () => {
  it('round-trips a run on a remote host and a local terminal', () => {
    const run = { kind: 'run', location: 'ssh:me@test-box', id: '20261115-1800-a' } as const
    const term = { kind: 'term', location: 'local', id: 'term-abc' } as const
    expect(parseSessionKey(sessionKey(run as never))).toEqual(run)
    expect(parseSessionKey('term/local/term-abc')).toEqual(term)
  })

  it.each([
    'run/local',
    'job/local/x',
    'run/ssh:-oProxy/x',
    'run/ssh:a b/x',
    'run/local/../x',
    'run/local/x/y',
    'run/elsewhere/x',
  ])('rejects %s', (raw) => {
    expect(parseSessionKey(raw)).toBeNull()
  })
})
