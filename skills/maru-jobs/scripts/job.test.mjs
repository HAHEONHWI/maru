import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { mapCloudStatus, parseCloudOutput, syncCursorCloud } from '../adapters/cursor-cloud.mjs'
import { mapGhRunStatus, parseGhPr, parseGhRun, syncGithub } from '../adapters/github.mjs'
import { buildLaunchCommand, parseLaunchArgs, readableText, runLaunch } from './launch.mjs'
import { applyUpdate, buildStartRecord, parseArgs, runCommand } from './job.mjs'
import { looksLikeSecret, parseJobRecord } from './record.mjs'

test('looksLikeSecret catches common tokens', () => {
  assert.equal(looksLikeSecret('token=ghp_abcdefghijklmnopqrstuvwxyz012345'), true)
  assert.equal(looksLikeSecret('Installing deps'), false)
})

test('parseArgs and start/update/finish/list round-trip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-'))
  const started = runCommand({
    command: 'start',
    flags: {
      id: '20261117-demo',
      title: 'Demo local agent',
      kind: 'local-agent',
      progress: 'boot',
      'jobs-dir': dir,
      stoppable: true,
    },
  })
  assert.equal(started.ok, true)
  assert.equal(started.record.status, 'running')

  const updated = runCommand({
    command: 'update',
    flags: { id: '20261117-demo', progress: 'halfway', 'jobs-dir': dir },
  })
  assert.equal(updated.record.progress, 'halfway')

  const finished = runCommand({
    command: 'finish',
    flags: { id: '20261117-demo', status: 'done', 'jobs-dir': dir },
  })
  assert.equal(finished.record.status, 'done')

  const listed = runCommand({ command: 'list', flags: { 'jobs-dir': dir, json: true } })
  assert.equal(listed.jobs.length, 1)
  assert.equal(listed.jobs[0].id, '20261117-demo')

  const disk = JSON.parse(readFileSync(join(dir, '20261117-demo.json'), 'utf8'))
  assert.equal(parseJobRecord(disk).ok, true)
})

test('buildStartRecord rejects missing fields', () => {
  assert.throws(() => buildStartRecord({ id: 'x' }), /title/)
})

test('applyUpdate merges links', () => {
  const next = applyUpdate(
    {
      version: 1,
      id: 'a',
      title: 't',
      kind: 'ci',
      where: { kind: 'cloud', label: 'github' },
      status: 'running',
      startedAt: '2026-11-17T10:00:00.000Z',
      updatedAt: '2026-11-17T10:00:00.000Z',
      links: { url: 'https://example.com/a' },
    },
    { 'pr-url': 'https://github.com/example/repo/pull/1' },
    '2026-11-17T10:01:00.000Z',
  )
  assert.deepEqual(next.links, {
    url: 'https://example.com/a',
    prUrl: 'https://github.com/example/repo/pull/1',
  })
})

test('launch builds engine argv and updates record with mocked tmux', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-launch-'))
  const flags = parseLaunchArgs([
    '--id',
    'launch-1',
    '--title',
    'Launch demo',
    '--engine',
    'claude',
    '--prompt',
    'do the thing',
    '--jobs-dir',
    dir,
  ])
  assert.deepEqual(buildLaunchCommand(flags), {
    bin: 'claude',
    args: ['--', 'do the thing'],
    engine: 'claude',
  })

  const calls = []
  const result = await runLaunch({
    flags,
    runTmux: async (args) => {
      calls.push(args)
      if (args[0] === 'has-session') return { ok: false }
      return { ok: true, stdout: '', stderr: '' }
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.record.status, 'running')
  assert.equal(result.record.instruction, 'do the thing')
  assert.equal(result.record.engine, 'claude')
  assert.deepEqual(result.record.attach, { kind: 'tmux', target: 'maru-jobs:launch-1' })
  assert.deepEqual(result.record.capabilities, ['takeControl'])
  assert.ok(calls.some((args) => args[0] === 'new-window'))
})

test('cursor cloud adapter maps status and writes finish', async () => {
  assert.equal(mapCloudStatus('Status: completed'), 'done')
  assert.equal(parseCloudOutput('https://cursor.com/agents/bc-test\nrunning').url, 'https://cursor.com/agents/bc-test')

  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-cloud-'))
  const result = await syncCursorCloud({
    flags: { id: 'cloud-1', 'agent-id': 'bc-test', 'jobs-dir': dir, title: 'Cloud demo' },
    runCli: async () => ({
      ok: true,
      stdout: 'status: completed\nhttps://cursor.com/agents/bc-test\n',
      stderr: '',
    }),
  })
  assert.equal(result.record.status, 'done')
  assert.equal(result.record.links.url, 'https://cursor.com/agents/bc-test')
})

test('github adapter maps runs and PRs', async () => {
  assert.equal(mapGhRunStatus('completed', 'success'), 'done')
  assert.equal(parseGhRun({ status: 'in_progress', conclusion: '', url: 'https://example.com/run' }).status, 'running')
  assert.equal(parseGhPr({ state: 'OPEN', url: 'https://github.com/example/repo/pull/2' }).status, 'waiting')

  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-gh-'))
  const runResult = await syncGithub({
    flags: { id: 'ci-1', repo: 'example/repo', 'run-id': '99', 'jobs-dir': dir },
    runGh: async () => ({
      ok: true,
      stdout: JSON.stringify({ status: 'completed', conclusion: 'failure', url: 'https://example.com/run/99' }),
      stderr: '',
    }),
  })
  assert.equal(runResult.record.status, 'failed')

  const prResult = await syncGithub({
    flags: { id: 'pr-1', repo: 'example/repo', pr: '2', 'jobs-dir': dir },
    runGh: async () => ({
      ok: true,
      stdout: JSON.stringify({ state: 'MERGED', mergedAt: '2026-11-17T10:00:00Z', url: 'https://github.com/example/repo/pull/2' }),
      stderr: '',
    }),
  })
  assert.equal(prResult.record.status, 'done')
  assert.equal(prResult.record.links.prUrl, 'https://github.com/example/repo/pull/2')
})

test('parseArgs help', () => {
  assert.equal(parseArgs(['--help']).command, 'help')
})

test('local-agent start declares worker capabilities and control file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-caps-'))
  const started = runCommand({
    command: 'start',
    flags: {
      id: '20261117-ctrl',
      title: 'Controlled agent',
      kind: 'local-agent',
      'jobs-dir': dir,
      stoppable: true,
    },
  })
  assert.equal(started.ok, true)
  assert.ok(started.record.capabilities.includes('steer'))
  assert.equal(started.record.control.kind, 'file')
  assert.match(started.record.control.path, /\.control\.json$/)
})

test('control inbox drain marks steer done', async () => {
  const { drainControlPending, emptyControlFile, writeControlFile } = await import('./control.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-drain-'))
  writeControlFile(dir, {
    ...emptyControlFile('w1'),
    pending: [
      {
        version: 1,
        id: 'req-1',
        workerId: 'w1',
        action: 'steer',
        text: 'focus tests',
        createdAt: '2026-11-17T10:00:00.000Z',
        status: 'pending',
      },
    ],
  })
  const result = await drainControlPending(dir, 'w1', async (req) => ({ ...req, status: 'done' }))
  assert.equal(result.handled, 1)
  assert.equal(result.file.pending.length, 0)
  assert.equal(result.file.processed[0].status, 'done')
})

test('control inbox drain keeps requests that arrive while it handles one', async () => {
  const { drainControlPending, emptyControlFile, readControlFile, writeControlFile } = await import(
    './control.mjs'
  )
  const dir = mkdtempSync(join(tmpdir(), 'maru-jobs-race-'))
  const request = (id, text) => ({
    version: 1,
    id,
    workerId: 'w1',
    action: 'steer',
    text,
    createdAt: '2026-11-17T10:00:00.000Z',
    status: 'pending',
  })
  writeControlFile(dir, { ...emptyControlFile('w1'), pending: [request('req-1', 'first')] })
  await drainControlPending(dir, 'w1', async (req) => {
    const inbox = readControlFile(dir, 'w1')
    writeControlFile(dir, { ...inbox, pending: [...inbox.pending, request('req-2', 'second')] })
    return { ...req, status: 'done' }
  })
  const after = readControlFile(dir, 'w1')
  assert.deepEqual(
    after.pending.map((req) => req.id),
    ['req-2'],
  )
  assert.deepEqual(
    after.processed.map((req) => req.id),
    ['req-1'],
  )
})

test('worker output reads like the terminal and hides credentials', () => {
  assert.equal(
    readableText('\x1b[32mready\x1b[0m\r\nloading 10%\rloading 100%\nexport API_KEY=abc123\n'),
    'ready\nloading 100%\n[redacted]',
  )
  assert.equal(readableText('x'.repeat(10), 4), 'xxxx')
})
