# 0017. Local and Cursor checks match CI

- Status: accepted
- Related: [0015-ci-faster-checks](0015-ci-faster-checks.md), ADR [0012-faster-ci-tooling](../adr/0012-faster-ci-tooling.md)

## Goal

Contributors and Cursor Cloud Agents run the same checks GitHub Actions runs, with one command, before opening a PR.

## Decisions

- `npm run check` (`scripts/check.mjs`) is the one list of steps. CI runs its groups as parallel jobs, and a final `check` job that needs them all keeps the required check name stable.
- A missing shellcheck or actionlint is skipped with a message, not a failure. `scripts/cloud-agent-setup.sh` installs the versions CI pins.
- `npm run check` runs only the tests the change affects, against the merge base with `origin/main`. A change under `.github/`, to a `package.json`, or to a Vitest config runs the full suite. Pushes to `main` run the full suite.
- A rule an agent could break by accident is a check, not a sentence in AGENTS.md (#1389). Tree rules live in `scripts/repo-rules.mjs`, one table entry per rule, and run in the `static` group. Rules about the pull request itself (title, issue link, labels, English text, image-only branches) live in `scripts/pr-rules.mjs` and run in their own `PR rules` workflow, so a label edit reruns a five-minute job instead of the whole suite.
- `PR rules` runs on `pull_request_target` so a fork pull request gets a token that can label it (#1595). Its `label` job adds missing `type:*`, `area:*`, and `priority:*` labels (`scripts/pr-labels.mjs`), and its `rules` job runs after it and reads the title, body, labels, and changed files from the API, because labels added with `GITHUB_TOKEN` start no new run and the event payload is stale. Both jobs check out the base branch and run only its scripts, never code from the pull request head; `scripts/workflow-runners.test.mjs` keeps it that way. The top level grants no permissions, the `label` job gets `pull-requests: write`, `issues: write`, and `contents: read`, and the `rules` job gets read access only. A change to these scripts takes effect on pull requests after it merges.
- GitHub blocks `pull_request_target` in public repositories by default with an Actions event policy, so the first runs on #1598 ended in `startup_failure` with no job and no API error; only the run page annotation named the policy (#1599). The repository policy in `.github/actions-policy.json` allows `pull_request_target` and `push` for `pr-rules.yml` only, so every other workflow keeps the default block. `scripts/workflow-runners.test.mjs` fails when the policy's events differ from the workflow's triggers. After changing either, an admin applies it with `gh api -X PUT repos/{owner}/{repo}/actions/policies/{id} --input .github/actions-policy.json` (`POST repos/{owner}/{repo}/actions/policies` the first time).
- The old-peer rule compares the protocol tables with the merge base, so methods that shipped before the rule are not reported.

## Non-goals

- Changing branch protection required-check names.
- Forcing shellcheck/actionlint on every contributor laptop (skip is OK).
- Replacing parallel CI jobs with a single serial job.

## Test plan

- `bash scripts/cloud-agent-setup.sh` twice: second run skips npm ci and tool downloads when unchanged.
- `npm run check` on a clean tree after setup.
- `gh api repos/{owner}/{repo}/actions/policies` lists the `pr-rules.yml` policy, and a pull request from a fork starts `PR rules` instead of ending in `startup_failure`.
- `node --test scripts/repo-rules.test.mjs scripts/pr-rules.test.mjs scripts/pr-labels.test.mjs`: each rule fails on a synthetic tree or pull request that breaks it and passes on one that follows it.
