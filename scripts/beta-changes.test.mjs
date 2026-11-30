import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const script = fileURLToPath(new URL('./beta-changes.sh', import.meta.url))
const skip = process.platform === 'win32' ? 'bash script' : false

function git(repo, ...args) {
  const r = spawnSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Person',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Person',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

function commitFile(repo, file, text) {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', `change ${file}`)
  return git(repo, 'rev-parse', 'HEAD')
}

function makeBox() {
  const root = mkdtempSync(join(tmpdir(), 'beta-changes-test-'))
  const repo = join(root, 'repo')
  mkdirSync(repo)
  git(repo, 'init', '-q')
  const beta = commitFile(repo, 'apps/desktop/src/app.ts', 'one')
  return { root, repo, beta }
}

function publish(box, body) {
  const file = join(box.root, 'support.json')
  writeFileSync(file, body)
  return pathToFileURL(file).href
}

function run(box, url) {
  const output = join(box.root, 'github-output')
  writeFileSync(output, '')
  const r = spawnSync('bash', [script, url], {
    cwd: box.repo,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' },
  })
  assert.equal(r.status, 0, r.stderr)
  return { ...r, output: readFileSync(output, 'utf8') }
}

for (const [label, file, changed] of [
  ['docs', 'docs/notes.md', 'false'],
  ['the web site', 'apps/web/index.html', 'false'],
  ['the desktop', 'apps/desktop/src/app.ts', 'true'],
  ['the server', 'apps/server/src/main.ts', 'true'],
  ['a shared package', 'packages/protocol/index.ts', 'true'],
  ['the lockfile', 'package-lock.json', 'true'],
]) {
  test(`a change to ${label} since the last Beta gives changed=${changed}`, { skip }, () => {
    const box = makeBox()
    try {
      commitFile(box.repo, file, 'two')
      const r = run(box, publish(box, JSON.stringify({ commit: box.beta })))
      assert.equal(r.output, `changed=${changed}\n`)
      assert.match(r.stderr, changed === 'true' ? /^Build: 1 files/ : /^Skip: nothing under/)
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })
}

for (const [label, url] of [
  ['an unreachable feed', (box) => pathToFileURL(join(box.root, 'missing.json')).href],
  ['a feed without a commit', (box) => publish(box, JSON.stringify({ latest: '1.2.3' }))],
  ['a feed that is not JSON', (box) => publish(box, 'not json')],
  ['a commit this repository does not have', (box) => publish(box, JSON.stringify({ commit: 'f'.repeat(40) }))],
]) {
  test(`${label} builds`, { skip }, () => {
    const box = makeBox()
    try {
      const r = run(box, url(box))
      assert.equal(r.output, 'changed=true\n')
      assert.match(r.stderr, /^Build: /)
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })
}
