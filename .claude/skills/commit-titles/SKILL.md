---
name: commit-titles
description: Commit message and pull request title convention for the Maru repo (Conventional Commits, the scopes this repo uses, and how release-please turns merge commits into the changelog). Use when writing a commit message, naming a branch, or opening or renaming a PR.
---

# Commit and PR titles

Every commit and every PR title in `chaeyn/maru` follows
[Conventional Commits](https://www.conventionalcommits.org/). The `PR rules`
workflow checks the PR title's type and scope shape; commit messages and the
choice of type are up to you.

## Format

```text
type(scope): summary in the imperative, lower case, no trailing period
```

- English, at most about 72 characters.
- Scope is optional but expected for code changes (see the list below).
- Breaking change: `type(scope)!: …` and a `BREAKING CHANGE: …` footer in the
  commit body.
- Branch names follow the same type: `type/short-description`
  (e.g. `fix/composer-focus`, `ci/linux-runner-main-only`).

## Types

| Type | Use for | In the changelog? |
| --- | --- | --- |
| `feat` | New user-visible behavior | Yes, **Features** (minor bump) |
| `fix` | Bug fix | Yes, **Bug Fixes** (patch bump) |
| `perf` | Faster, same behavior | Yes, **Performance Improvements** |
| `revert` | Reverting a commit | Yes |
| `refactor` | Code change with no behavior change | No |
| `test` | Tests only | No |
| `docs` | Docs, specs, ADRs only | No |
| `style` | Formatting or visual polish with no behavior change | No |
| `ci` | GitHub Actions workflows, runner docs | No |
| `build` | Build tooling, packaging | No |
| `chore` | Repo upkeep, dependency bumps (`chore(deps): …`) | No |

## Scopes used in this repo

Prefer an existing scope. Most-used first:

- `desktop`: the Electron app in `apps/desktop`
- `server`: Maru Server and the `maru` CLI in `apps/server`. Write `server`,
  not `maru-server` (older commits used `maru-server`)
- `assistant`: bot behavior and bundled skills
- `openclaw-bridge` (older commits: `bridge`), `memory-import`, `maru-jobs`:
  the packages of the same name
- `spec`, `adr`, `design`, `product`, `future`: with `docs`, the document
  area touched
- `ci`, `release`, `deps`, `scripts`, `notices`, `skills`, `install`,
  `routines`, `workers`

Omit the scope only for changes that span the whole repo (e.g. `chore: …`).

## Examples

```text
feat(desktop): show a bot's Workers as one list above the composer
fix(desktop): focus the composer after a file is attached
test(desktop): tear down the Workers e2e tmux server after each test
fix(server): exit maru serve on SIGTERM while a client is connected
docs(spec): document the local CI parity script
ci: run check on main pushes only, on the Linux runner
chore(deps): bump vitest to 5.1.0
feat(openclaw-bridge)!: rename the session start RPC
```

Bad: `Update FUTURE`, `fix stuff`, `WIP`, `feat: Added new thing.`,
Korean-only titles.

## How release-please reads them

- PRs are merged with a **merge commit** (squash and rebase are disabled). The
  repo sets the merge commit title to the **PR title** and appends `(#N)`, and
  the body to the PR body.
- `release-please` (`.github/workflows/release-please.yml`) runs only when the
  maintainer starts it (Run workflow, optional `version`). It parses every commit
  that landed on `main` since the last release: the merge commit and each commit from the branch.
  So the PR title becomes a changelog line, and so does each `feat`/`fix`
  commit on the branch. Keep branch commits honest: do not label a test-only
  commit `feat`.
- Commits that are not Conventional (for example
  `Merge remote-tracking branch 'origin/main' into …`) are ignored. That is
  fine; merging `origin/main` into your branch is the expected workflow.
- Before 1.0, `feat` bumps the minor version and `fix` the patch version; a
  breaking change also bumps the minor version (`bump-minor-pre-major`).
- A wrong PR title cannot be fixed after merge without rewriting `main`, so
  check it before you ask for a merge: `gh pr view --json title`.

## Checklist before `gh pr create`

1. PR title matches the format above and the main change of the PR.
2. Type matches what a user of the release notes should see (`feat`/`fix`
   only for user-visible changes).
3. The body has the exact verification commands and results (see AGENTS.md).
