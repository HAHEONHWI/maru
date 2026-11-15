# Contributing to Maru

Thanks for your interest! Maru is currently a personal project in early development, but it is run like an open-source project from day one.

## Workflow

1. **Open or pick an issue.** Use the bug / feature / task templates. Every PR links to an issue.
2. **Spec first.** Non-trivial features start with a spec in `docs/specs/`. Architecture decisions get an ADR in `docs/adr/`.
3. **Branch.** `type/short-description`, e.g. `feat/assistant-panel`.
4. **Commit** using [Conventional Commits](https://www.conventionalcommits.org/): `feat(assistant): stream replies`, `fix(sync): …`, `docs: …`, `chore: …`.
5. **Open a PR** using the template. The PR title must also follow Conventional Commits; it becomes the merge commit title. AI agents must also follow [docs/agent-pr-hygiene.md](docs/agent-pr-hygiene.md) (PR labels, English metadata, verification commands).
6. **CI must pass.** `main` is protected; PRs land as merge commits so every branch commit stays in history (squash and rebase are disabled).

## Labels

- `type:*` — bug, feature, task, docs, chore
- `area:*` — assistant, desktop, web, ios, notes, calendar, sync, infra, docs
- `priority:*` — p0 (now), p1 (this milestone), p2 (later)

## Code borrowed from other projects

Record it in `docs/PROVENANCE.md` with source repo, path, commit, and license or permission.

## Releases

release-please opens a release PR from Conventional Commits on `main`.
Versions stay on the `0.x` line while pre-1.0: `feat` bumps minor, `fix` bumps patch.
Merging the release PR tags `vX.Y.Z` and updates `CHANGELOG.md`.
Ship `1.0.0` only by explicit decision (commit footer `Release-As: 1.0.0`).

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
