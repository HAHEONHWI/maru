# 0017. Local and Cursor checks match CI

- Status: accepted
- Related: [0015-ci-faster-checks](0015-ci-faster-checks.md), ADR [0012-faster-ci-tooling](../adr/0012-faster-ci-tooling.md)

## Goal

Contributors and Cursor Cloud Agents run the same checks GitHub Actions runs, with one command, before opening a PR.

## Scope

- Root `npm run check`: fail-fast sequence matching CI order available locally (shellcheck → actionlint → markdownlint → `notices:check` → `check:case-collisions` → `lint` → `typecheck` → `test:changed` → `build`).
- Missing shellcheck / actionlint: skip with a clear message (not a failure). Cursor `scripts/cloud-agent-setup.sh` installs the same pinned versions as `.github/workflows/ci.yml` (shellcheck 0.10.0, actionlint 1.7.7).
- `markdownlint-cli2` as a root devDependency so markdown lint matches CI without a global install.
- `npm run test:changed`: `scripts/ci-test.mjs` in `changed` mode against the merge base with `origin/main` by default (`MARU_TEST_CHANGED` or `MARU_TEST_BASE` override). A change under `.github/`, to a `package.json`, or to a Vitest config runs the full suite (`forceRerunTriggers` in the root `vitest.config.ts`). `npm test` stays the full suite.
- `.nvmrc` = `24`; `packageManager` = `npm@11.19.1` (Node 24.22.x ships this npm; same as Actions `setup-node` with `node-version: "24"`).
- Docs (`AGENTS.md`, `CONTRIBUTING.md`, `docs/agent-pr-hygiene.md`) tell agents to run and report `npm run check`.

## CI jobs

`scripts/check.mjs` holds the steps as one table, each step in a group: `static` (shellcheck through typecheck, with `build:deps`), `test` (`test:changed`), and `build`. `npm run check` runs every group in order; `node scripts/check.mjs static build` runs only those groups.

`ci.yml` and `pr.yml` run the groups as parallel jobs on `ubuntu-24.04`:

- `static`: `node scripts/check.mjs static`, then the skills and scripts tests (`node scripts/ci-test.mjs node`).
- `build`: `node scripts/check.mjs build`.
- `test (i/4)`: `npm run build:deps`, then Vitest with `MARU_TEST_SHARD=i/4` (`--shard`). `ci.yml` runs the full suite, `pr.yml` the changed tests (`node scripts/test-changed.mjs vitest`).
- `check`: needs the others and fails unless every one succeeded, so the required check name stays `check`.

Each job restores the npm and `node_modules` caches keyed on `package-lock.json` (`.github/actions/setup-npm`).

## Non-goals

- Changing branch protection required-check names.
- Forcing shellcheck/actionlint on every contributor laptop (skip is OK).
- Replacing parallel CI jobs with a single serial job.

## Test plan

- `bash scripts/cloud-agent-setup.sh` twice: second run skips npm ci and tool downloads when unchanged.
- `npm run check` on a clean tree after setup.
- `npm run test:changed` with default base and with `MARU_TEST_CHANGED` set.
- `shellcheck scripts/*.sh` and `actionlint` when tools are installed.
