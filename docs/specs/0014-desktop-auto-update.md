# 0014. Desktop auto-update from public R2 releases

- Status: accepted
- Milestone: M2
- Issue: #147, #169, #247
- Related: ADR [0011](../adr/0011-desktop-auto-update.md), spec [0007](0007-one-line-installer.md), PRODUCT.md §13.1

## Goal

The installed Maru desktop app (macOS arm64 and Linux x64 AppImage) checks a
public release host feed, downloads a newer build in the background, and
restarts into it after the user agrees. Stable uses
`https://releases.maru.chaeyn.com/desktop/latest`. Opt-in Beta and Nightly
channels use `…/desktop/beta` and `…/desktop/nightly`. The GitHub repo can stay
private. Unpackaged and unsigned builds stay quiet.

## User stories

- On launch (and periodically when automatic checks are on), I learn when a
  newer release is ready without hunting Release pages or holding a token.
- The download does not interrupt my work; I restart when I choose.
- If an agent run is still active, Maru warns before restarting for an update.
- In Settings → General → Updates I can pick Stable, Beta, or Nightly, check
  now, and turn automatic checks off.
- A Nightly or Beta build shows a clear channel label in Settings / About.
- `install.sh` and the stable DMG/AppImage names keep working from the same
  host; `MARU_CHANNEL=nightly` / `beta` / legacy `dev` install from those feeds.

## Scope

| In | Out |
|---|---|
| `electron-updater` + generic provider on R2 (ADR 0011) | Windows |
| mac arm64 zip (+ keep DMG) and Linux x64 AppImage | Unsigned / unpackaged update checks |
| `latest-mac.yml` / `latest-linux.yml` + blockmaps on R2 (`desktop/<tag>/`, `desktop/latest/`, `desktop/beta/`, `desktop/nightly/`, `desktop/dev/` compat) | Shipping a GitHub or R2 token in the repo or binary |
| Settings → Updates channel + automatic-check + quiet "Restart to update" notice | Forcing install while a run is active without warning |
| `desktop-dev-build` (Nightly) and `desktop-beta-build` CI (manual dispatch) | End-to-end update against a live R2 object in CI |
| Unit tests for update policy and channel/version logic | |

## Design

### Eligibility

Updates run only when packaged and release-shaped: macOS code-signed app, or
Linux process started as an AppImage (`APPIMAGE`). Otherwise status is
`disabled` and Settings explains that this build does not update.

### Channels and feeds

| Channel | Default | Feed URL | Who publishes | Version shape |
|---|---|---|---|---|
| Stable | yes | `…/desktop/latest` | `desktop-build` on a release tag | `X.Y.Z` (release-please) |
| Beta | opt-in | `…/desktop/beta` | `desktop-beta-build` (manual dispatch) | `<next-minor>-beta.<n>` |
| Nightly | opt-in | `…/desktop/nightly` | `desktop-dev-build` (manual dispatch) | `<next-minor>-nightly.<n>` |

`electron-builder.yml` declares the Stable URL for packaged releases:

```yaml
publish:
  provider: generic
  url: https://releases.maru.chaeyn.com/desktop/latest
```

Nightly CI overrides `-c.publish.url` to `…/desktop/nightly` and stamps the
app version as `<next-minor>-nightly.<n>` (for example `0.7.0-nightly.29`
when the package is `0.6.0`). Beta does the same with `-beta.<n>` and
`…/desktop/beta`. Nightly also mirrors the feed objects to `desktop/dev/` so
older Development-channel clients keep updating.

#### Prerelease build number

`<n>` counts builds of one base version on one channel.
`scripts/desktop-channel-version.mjs` reads the channel feed's
`latest-mac.yml` and `latest-linux.yml` before the build:

- A published version with the same base and channel gives `n + 1` (the higher
  of the two files), so `n` never goes down within a base and installed apps
  keep updating.
- A different base, or a clean HTTP 404 on both files, gives `1`. The first
  `0.8.0` Nightly is `0.8.0-nightly.1`.
- Any other response (network error, 5xx, a feed without `version:`, or a feed
  base newer than the one being built) fails the job instead of guessing.

The workflow `run_number` only appears in the job log.

#### SemVer prerelease ordering

At the same `X.Y.Z` base, SemVer orders prerelease identifiers
lexicographically for non-numeric segments:

`X.Y.Z-beta.N` < `X.Y.Z-nightly.M` < `X.Y.Z`

So Nightly is newer than Beta at the same base, and any Stable release at that
base is newer than both. `allowDowngrade` stays false on every channel, so:

- Beta or Nightly → Stable never installs an older tagged build.
- Nightly → Beta never installs a lower SemVer Beta when the installed Nightly
  is already ahead.

At runtime the main process calls `setFeedURL` from the saved channel. Flags:

- Stable: `allowPrerelease=false`, `allowDowngrade=false`
- Beta / Nightly: `allowPrerelease=true`, `allowDowngrade=false`

Older settings files that still say `development` / `dev` parse as Nightly.
Stable users never read `desktop/beta` or `desktop/nightly`. Nightly builds are
labeled "Nightly build" when the installed version matches `-nightly.<digits>`
(or legacy `-dev.<digits>`). Beta builds match `-beta.<digits>`.

### Release-host layout

Tagged release (`desktop-build`):

- mac: zip, DMG, stable `Maru-mac-arm64.dmg` + `.sha256`, `latest-mac.yml`, blockmaps
- linux: AppImage, stable `Maru-linux-x86_64.AppImage` + `.sha256`, `latest-linux.yml`, blockmaps
- Objects under `desktop/<tag>/` and overwrite `desktop/latest/`

Nightly (`desktop-dev-build`, workflow file name kept for history):

- Same artifact shapes, version `<next-minor>-nightly.<n>`
- Objects under `desktop/<version>/`, overwrite `desktop/nightly/`, and mirror
  to `desktop/dev/` for compat
- Never writes `desktop/latest/`
- Concurrency group `desktop-dev-build` with `cancel-in-progress: true`
- Manual `workflow_dispatch` only; self-hosted labels stay `maru-mac` / `maru-ci`

Beta (`desktop-beta-build`):

- Same artifact shapes, version `<next-minor>-beta.<n>`
- Objects under `desktop/<version>/` and overwrite `desktop/beta/` only
- Never writes `desktop/latest/` or `desktop/nightly/`
- Manual `workflow_dispatch` only (main or a release branch ref)

`scripts/publish-desktop-r2.sh <tag> <mac|linux> [latest|nightly|beta]`
selects the feed prefix (`latest` default). `nightly` also mirrors to `dev`.

### Main process

- Channels under `updater:*` on the typed preload bridge.
- Preference: `userData/updater-settings.json` (`autoCheck` default true,
  `channel` default `stable`; older files without `channel` parse as Stable;
  `development` / `dev` map to Nightly).
- When eligible and `autoCheck`, check on ready and every four hours; always
  allow a manual check from Settings; re-check when the channel changes.
- `autoDownload` on; push status to the renderer (`checking`, `available`,
  `downloading`, `ready`, `not-available`, `error`, `disabled`).
- `restartToUpdate` calls `quitAndInstall` after the renderer confirms.

### UI

- Quiet banner (same tone as the workspace layout notice): "Restart to update"
  with Restart / Dismiss when status is `ready`.
- Restart with active assistant or workspace runs opens a confirm dialog.
- Settings → General → Updates: channel segmented control (Stable / Beta /
  Nightly), automatic-check Switch, "Check for updates" button, short status
  line, and a Nightly or Beta build row when the installed version matches.
- Settings → General → About: version line; appends the channel label for
  Nightly / Beta installs.

### Installer

`install.sh` uses `MARU_CHANNEL=stable|beta|nightly|dev` when
`MARU_VERSION=latest` (default stable → `desktop/latest/`; `beta` →
`desktop/beta/`; `nightly` → `desktop/nightly/`; legacy `dev` →
`desktop/dev/`). An explicit `MARU_VERSION` still pins `desktop/<tag>/`.

### Private repository

The source repo stays private. Public install and update traffic use R2 only.
No `GH_TOKEN` is required on user machines for desktop updates or `install.sh`.

## Test plan

- Unit-test eligibility, settings parse (including Development → Nightly
  migration), channel feed URLs / flags, Nightly/Beta version detection,
  version helpers (`desktop-channel-version.mjs`), active-run warning, and
  notice copy.
- Service tests: Stable / Beta / Nightly `setFeedURL`, no downgrade on channel
  switch, re-check on channel change.
- `npm run typecheck`, `lint`, `test`, `build` in the desktop workspace.
- actionlint on the workflows; shellcheck on `scripts/*.sh`;
  `sh scripts/install.sh --dry-run`,
  `MARU_CHANNEL=nightly sh scripts/install.sh --dry-run`, and
  `MARU_CHANNEL=beta sh scripts/install.sh --dry-run`.
- Human: signed mac / AppImage install sees a check against R2; unsigned /
  `npm run dev` stays disabled (not required in cloud CI).
