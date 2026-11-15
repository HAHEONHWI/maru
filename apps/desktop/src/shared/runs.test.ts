import { describe, expect, it } from 'vitest'
import { parseRunId, parseRunsSettings, runName } from './runs'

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

describe('parseRunsSettings', () => {
  const ssh = { kind: 'ssh', host: 'test-box', session: 'maru', root: '~/dev/maru-runs' }

  it('accepts local and ssh settings, trimmed', () => {
    expect(parseRunsSettings({ ...ssh, host: ' me@test-box ' })).toEqual({
      ...ssh,
      host: 'me@test-box',
    })
    expect(
      parseRunsSettings({ kind: 'local', host: '', session: 'maru-runs', root: '/srv/runs' }),
    ).toMatchObject({ kind: 'local' })
  })

  it.each([
    ['an ssh option as host', { ...ssh, host: '-oProxyCommand=sh' }],
    ['a host with spaces', { ...ssh, host: 'test-box ls' }],
    ['no host for ssh', { ...ssh, host: '' }],
    ['a session with a colon', { ...ssh, session: 'maru:1' }],
    ['a relative root', { ...ssh, root: 'dev/runs' }],
    ['a root with a newline', { ...ssh, root: '/srv/runs\nrm' }],
    ['an unknown kind', { ...ssh, kind: 'ftp' }],
  ])('rejects %s', (_name, raw) => {
    expect(typeof parseRunsSettings(raw)).toBe('string')
  })
})
