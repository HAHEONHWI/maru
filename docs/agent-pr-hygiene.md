# PR hygiene for AI agents

Read this before opening or updating a pull request in `chaeyn/maru`.
Human contributors may follow [CONTRIBUTING.md](../CONTRIBUTING.md); this file is the agent checklist derived from real misses (see PR #26).

## Required shape

| Item | Rule | Bad example | Good example |
|---|---|---|---|
| Branch | `type/short-description` | `patch-1`, `update-docs` | `docs/future-windows-cu-local-memory-plugin` |
| PR title | [Conventional Commits](https://www.conventionalcommits.org/); becomes merge commit title and a changelog line. No CI checks it: follow the [commit-titles skill](../.claude/skills/commit-titles/SKILL.md) | `Update FUTURE` | `docs(future): Windows computer-use idea and local agent memory plugin` |
| Issue | Open or pick an issue first. Every PR links it | Why with no issue | `Closes #25` in **Why** (or body) |
| Base | `main` | random default | `main` |
| Body | Use [.github/PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) sections | free-form only | `## What` / `## Why` / `## How it was verified` / `## Checklist` / `## Screenshots` |
| Language | **PR title and PR body in English** (repo docs may be Korean; GitHub PR metadata matches recent merged PRs such as #9, #18) | Korean-only What/Why | English What/Why; Korean only inside quoted doc paths if needed |
| Labels on the **PR** | Set on the PR itself. Issue labels do **not** copy automatically | Issue has `type:docs`, PR has none | PR: `type:docs`, `area:docs`, `priority:p2` (or p0/p1 as appropriate) |
| Merge style | Merge commit (squash/rebase disabled) | squash locally then force | normal commits + merge PR |

### Label cheatsheet

- `type:*` — `docs`, `bug`, `feature`, `task`, `chore`, …
- `area:*` — `docs`, `desktop`, `assistant`, … (match the change)
- `priority:*` — `p0` now, `p1` this milestone, `p2` later

Docs-only planning work is usually `type:docs` + `area:docs` + `priority:p2`.

## Verification block (do not fake)

- Run every check that applies. **Never claim a check passed if you did not run it.**
- If a check does not apply, leave it unchecked and write **`(n/a, reason)`** on the same line.
- **Default for code and mixed PRs:** run and report `npm run check` (same steps as CI, fail-fast; see `docs/specs/0017-local-ci-parity.md`). Put the exact command and result after the checkbox.
- For **docs-only** PRs when a full `check` is unnecessary, mirror PR #9:

```markdown
## How it was verified

- [x] check / markdownlint: `npm run markdownlint` (or `npx markdownlint-cli2 --config .markdownlint.jsonc "<paths you changed>"`) → Summary: 0 issues
- [ ] typecheck (n/a, docs only)
- [ ] tests (n/a)
- [x] build / manual check: …what you actually read or grepped…
```

- Put the **exact command and result** after the checkbox (as #9 did). “looks fine” is not enough.
- Prefer `npm run check` over listing typecheck / lint / test / build separately. If you cannot run `check`, say what ran and what was skipped (shellcheck/actionlint may skip with a message when missing).

## Docs-only extras

- Prefer `npm run markdownlint` (uses `.markdownlint.jsonc`) on the tree, or `markdownlint-cli2` on every changed `*.md`.
- No secrets, tokens, personal paths, organization identifiers, or private export contents (same as Grok import rules in spec 0004).
- Behavior/architecture text → update `docs/specs/` and/or `docs/FUTURE.md` / ADR; tick the checklist item with paths.
- `docs/PROVENANCE.md` only if code was borrowed; otherwise checklist **(n/a)**.

## Screenshots

- UI change: attach shots. Never push a branch that only holds screenshots or other images (for example `assets/*` or `docs/*-assets`) to this repository. Put PR screenshots in a secret gist or attach them to the PR on GitHub, and link them from the PR body.
- Docs/CI-only: `N/A (docs)` or similar.

## Pre-submit agent script (mental)

1. Issue exists and PR will `Closes #N`.
2. Branch name + conventional PR title.
3. English body from template.
4. `gh pr create` / `gh pr edit` **and** `gh pr edit N --add-label "type:…,area:…,priority:…"`.
5. Run `npm run check` (after `bash scripts/cloud-agent-setup.sh` on Cursor VMs); paste command/result. Note any skipped tools.
6. Compare once to a recent similar PR (`gh pr view 9` for docs, `gh pr view 18` for desktop fix).
7. `npm run check` green locally and the PR's checks green before asking a human to merge (`CI` `check` on the self-hosted runner while the repository is private, `PR checks` once it is public); dispatch it on the branch (`gh workflow run ci.yml --ref <branch>`) only when the local run cannot cover something, and never on a branch that holds unreviewed code from a fork.

## What went wrong on PR #26 (do not repeat)

1. PR opened **without labels** while the issue had labels.
2. PR body written in **Korean** while recent project PRs use **English** for GitHub metadata.
3. Verification listed unchecked boxes without **n/a** and without running **markdownlint**.

After correction, #26 matched docs PR #9 shape and was merged as `61b0d68`.
