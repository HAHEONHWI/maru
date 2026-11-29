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
const ARTIFACTS = `repos/${REPO}/actions/artifacts?name=ci-tested-tree-${TREE}&per_page=100`
const RUN = `repos/${REPO}/actions/runs/7`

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
  [ARTIFACTS]: `7 ${HEAD}`,
  [RUN]: 'pull_request success .github/workflows/ci.yml',
}

test('a merge commit whose tree passed on its pull request head is skipped', { skip }, () => {
  const r = check(passed)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.output, 'skip=true\n')
  assert.match(r.stdout, /passed in pull request run 7/)
})

const cases = {
  'a commit with one parent': { ...passed, [COMMIT]: `${TREE} ${BASE}` },
  'an octopus merge': { ...passed, [COMMIT]: `${TREE} ${BASE} ${HEAD} ${'c'.repeat(40)}` },
  'a tree no pull request run tested': { ...passed, [ARTIFACTS]: '' },
  'a tested tree from another head': { ...passed, [ARTIFACTS]: `7 ${'c'.repeat(40)}` },
  'a failed pull request run': { ...passed, [RUN]: 'pull_request failure .github/workflows/ci.yml' },
  'a push run on the same tree': { ...passed, [RUN]: 'push success .github/workflows/ci.yml' },
  'a run of another workflow': { ...passed, [RUN]: 'pull_request success .github/workflows/other.yml' },
  'an API error on the commit': { [ARTIFACTS]: `7 ${HEAD}`, [RUN]: passed[RUN] },
  'an API error on the artifacts': { [COMMIT]: passed[COMMIT], [RUN]: passed[RUN] },
  'an API error on the run': { [COMMIT]: passed[COMMIT], [ARTIFACTS]: `7 ${HEAD}` },
}

for (const [name, answers] of Object.entries(cases)) {
  test(`${name} runs the full check`, { skip }, () => {
    const r = check(answers)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.output, 'skip=false\n')
  })
}
