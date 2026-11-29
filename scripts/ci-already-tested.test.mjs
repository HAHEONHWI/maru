import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./ci-already-tested.sh', import.meta.url))
const skip = process.platform === 'win32' ? 'bash script' : false

const REPO = 'test-owner/test-repo'
const SHA = 'a'.repeat(40)
const TREE = 't'.repeat(40)
const BASE = 'b'.repeat(40)
const HEAD = 'h'.repeat(40)
const COMMIT = `repos/${REPO}/git/commits/${SHA}`
const RUNS = `repos/${REPO}/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${HEAD}&per_page=1`
const JOBS = `repos/${REPO}/actions/runs/7/jobs`
const LOG = `repos/${REPO}/actions/jobs/11/logs`
const logWith = (tree) =>
  [
    '2026-01-01T00:00:00.0000000Z ##[group]Run echo "ci-tested-tree $(git rev-parse \'HEAD^{tree}\')"',
    `2026-01-01T00:00:01.0000000Z ci-tested-tree ${tree}\r`,
    '2026-01-01T00:00:02.0000000Z Cleaning up orphan processes',
  ].join('\n')

function check(answers) {
  const root = mkdtempSync(join(tmpdir(), 'ci-tested-test-'))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const fixture = join(root, 'answers.json')
  const output = join(root, 'output')
  writeFileSync(fixture, JSON.stringify(answers))
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\nexec '${process.execPath}' -e 'const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const v = a[process.argv[3]]; if (v === undefined) process.exit(1); process.stdout.write(v + "\\n")' '${fixture}' "$@"\n`,
  )
  chmodSync(join(bin, 'gh'), 0o755)
  try {
    const r = spawnSync('bash', [script], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH}`, REPO, SHA, GITHUB_OUTPUT: output },
    })
    return { ...r, output: readFileSync(output, 'utf8') }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const passed = {
  [COMMIT]: `${TREE} ${BASE} ${HEAD}`,
  [RUNS]: '7',
  [JOBS]: '11',
  [LOG]: logWith(TREE),
}

const without = (key) => Object.fromEntries(Object.entries(passed).filter(([k]) => k !== key))

test('a merge commit whose tree passed on its pull request head is skipped', { skip }, () => {
  const r = check(passed)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.output, 'skip=true\n')
  assert.match(r.stdout, /passed in pull request run 7 on head h+; skipping/)
})

const cases = {
  'a commit with one parent': { ...passed, [COMMIT]: `${TREE} ${BASE}` },
  'an octopus merge': { ...passed, [COMMIT]: `${TREE} ${BASE} ${HEAD} ${'c'.repeat(40)}` },
  'a head with no successful pull request run': { ...passed, [RUNS]: '' },
  'a run without a successful check job': { ...passed, [JOBS]: '' },
  'a last run that tested another tree': { ...passed, [LOG]: logWith('c'.repeat(40)) },
  'a log that only shows the command': { ...passed, [LOG]: logWith('').split('\n')[0] },
  'an API error on the commit': without(COMMIT),
  'an API error on the runs': without(RUNS),
  'an API error on the jobs': without(JOBS),
  'an API error on the log': without(LOG),
}

for (const [name, answers] of Object.entries(cases)) {
  test(`${name} runs the full check`, { skip }, () => {
    const r = check(answers)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.output, 'skip=false\n')
  })
}
