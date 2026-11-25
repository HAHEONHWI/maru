# Contributing to Maru

Thanks for your interest! Maru is in early development and has one maintainer. Issues and pull requests are welcome.

## Host tools for Runs and terminals

Background runs and lasting terminals need **tmux** on each runs location. The one-line installer installs missing required tools after the app unless you pass `--no-deps`; the desktop app repeats the check under **Settings → Setup check**. Catalog and recipes: [docs/specs/0022-required-tools-setup.md](docs/specs/0022-required-tools-setup.md) and `apps/desktop/src/shared/required-tools.ts`.

## Workflow

1. **Open or pick an issue.** Use the bug / feature / task templates. Every PR links to an issue.
2. **Spec first.** Non-trivial features start with a spec in `docs/specs/`. Architecture decisions get an ADR in `docs/adr/`.
3. **Branch.** `type/short-description`, e.g. `feat/assistant-panel`.
4. **Commit** using [Conventional Commits](https://www.conventionalcommits.org/): `feat(assistant): stream replies`, `fix(sync): …`, `docs: …`, `chore: …`.
5. **Open a PR** using the template. The PR title must also follow Conventional Commits; it becomes the merge commit title and a changelog line ([commit-titles skill](.claude/skills/commit-titles/SKILL.md)). CI does not run on PRs, because the CI runners are the maintainer's own machines and never run code from a pull request. Run `npm run check` locally and paste the command and its result in the PR; CI `check` runs on pushes to `main`. AI agents must also follow [docs/agent-pr-hygiene.md](docs/agent-pr-hygiene.md) (PR labels, English metadata, verification commands).
6. **Run the same checks as CI locally** before asking for review: `npm run check` (Node 24 / npm from `.nvmrc` and `packageManager`). Use `npm run test:changed` alone when you only need affected tests; `npm test` still runs the full suite. Cursor Cloud Agents should run `bash scripts/cloud-agent-setup.sh` first.
7. **Merging.** `main` is protected and the maintainer merges. PRs land as merge commits so every branch commit stays in history (squash and rebase are disabled).

## Privacy: never commit personal data

Maru is a public repository. Do not commit:

- Real names, email addresses, phone numbers, postal addresses, account IDs.
- Tokens, keys, passwords, cookies, OAuth grants.
- IP addresses and hostnames of the maintainer's or any user's machines and domains.
- Chat or assistant exports, memory/profile files, migrated notes.
- Screenshots of real apps or accounts, including reference screenshots.

Keep private material in a private directory outside the repo and never reference its real path. Use synthetic fixtures in tests and describe references in words. See [AGENTS.md](AGENTS.md#privacy-rule-read-first).

## Labels

- `type:*` — bug, feature, task, docs, chore
- `area:*` — assistant, desktop, web, ios, notes, calendar, sync, infra, docs
- `priority:*` — p0 (now), p1 (this milestone), p2 (later)

## Code borrowed from other projects

Record it in `docs/PROVENANCE.md` with source repo, path, commit, and license or permission. Apache-2.0 or other notice-bearing code also needs its notices in `THIRD_PARTY_NOTICES.md`.

## Releases (maintainer)

This section and the two below describe what the maintainer does to ship a build. They need the repository's signing secrets and release bucket, so contributors do not need them.

The release-day order for v0.1.0, and the checklist for every release after it, is [docs/releasing.md](docs/releasing.md).

Releases are cut on demand, usually when a milestone is done or a fix needs to ship.
To start one, run the `release-please` workflow from the Actions tab (Run workflow) or
`gh workflow run release-please.yml`. It opens or refreshes the release PR from the
Conventional Commits on `main`; ordinary merges to `main` do not open release PRs.
Versions stay on the `0.x` line while pre-1.0: `feat` bumps minor, `fix` bumps patch.
Merging the release PR tags `vX.Y.Z` and updates `CHANGELOG.md`.
The same PR also bumps workspace `package.json` / `package-lock.json` versions
(`apps/desktop`, `packages/memory-import`, `apps/server`, and the server's
`@chaeyn/maru-memory-import` dependency) via
`extra-files` in `release-please-config.json`, so electron-builder asset names
match the tag.
Ship `1.0.0` only by explicit decision (commit footer `Release-As: 1.0.0`).

### Desktop update channels

Maru follows the common Electron-style channel split. release-please only
produces Stable `X.Y.Z` tags. Opt-in feeds use SemVer prerelease labels:

| Channel | Version | Feed | Workflow |
|---|---|---|---|
| Stable | `X.Y.Z` | `desktop/0/latest` | `desktop-build` on a release tag |
| Beta | `<base>-beta.N` (base: next minor, or next patch once Stable shipped it) | `desktop/0/beta` | `desktop-beta-build` (manual dispatch) |
| Nightly | `<base>-nightly.N` (base: next minor, or next patch once Beta or Stable shipped it; macOS only unless `linux=true`) | `desktop/0/nightly` | `desktop-dev-build` (manual dispatch) |

At the same base version, SemVer orders `X.Y.Z-beta.N` < `X.Y.Z-nightly.M` <
`X.Y.Z`. The in-app updater keeps `allowDowngrade=false`, so Beta/Nightly never
install an older Stable, and Nightly never steps down to a lower SemVer Beta.
Settings → Updates offers Stable / Beta / Nightly. `install.sh` accepts
`MARU_CHANNEL=stable|beta|nightly` (legacy `dev` still reads the frozen
`desktop/dev/`). Each publish writes `support.json` next to `latest-mac.yml`.
`minSupported` comes from `release-floor.json` unless that release's body has a
line `minSupported: X.Y.Z`, which applies to that publish only.
Details: [docs/specs/0014-desktop-auto-update.md](docs/specs/0014-desktop-auto-update.md)
and [docs/specs/0045-shared-release.md](docs/specs/0045-shared-release.md).

### Desktop Mac packaging

- **Dev / dogfood** (`npm run dist:mac:dev`, or the same script via `-w @chaeyn/maru-desktop`): always recompiles (deletes `apps/desktop/out/` first), Developer ID **sign only**, notarization off. Writes `apps/desktop/release/Maru-mac-arm64.dmg` and `Maru-mac-arm64.dmg.sha256`. Installs via `curl | sh` carry no quarantine flag, so Gatekeeper does not require notarization; signing keeps a stable Keychain identity for `safeStorage` and device pairing. Browser-downloaded non-notarized DMGs are blocked by Gatekeeper.
- **Release / tagged** (`npm run dist:mac -w @chaeyn/maru-desktop` and CI `desktop-build`): always recompiles the same way, then **sign + notarize**. `desktop-build` fails if the Apple secrets are missing.
- **CI Mac runners:** `desktop-dev-build`, `desktop-beta-build`, and `desktop-build` use the self-hosted Apple Silicon labels `maru-mac` / `maru-ci` as configured today. Setup and security notes: [docs/self-hosted-mac-runner.md](docs/self-hosted-mac-runner.md).
- **CI Linux runner:** the `check` job in `ci.yml` runs on `[self-hosted, Linux, X64, maru-ci-linux]`: [docs/self-hosted-linux-runner.md](docs/self-hosted-linux-runner.md).

## Code of Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
