# 0014. Desktop auto-update from public R2 releases

- Status: accepted
- Milestone: M2
- Issue: #147, #169, #247
- Related: ADR [0011](../adr/0011-desktop-auto-update.md), spec [0007](0007-one-line-installer.md), PRODUCT.md §13.1

## Goal

The installed Maru desktop app (macOS arm64) checks a
public release host feed, downloads a newer build in the background, and
restarts into it after the user agrees. From the 0.1.0 line, Stable uses
`https://releases.maru.chaeyn.com/desktop/0/latest`. Opt-in Beta and Nightly
channels use `…/desktop/0/beta` and `…/desktop/0/nightly`. The previous
`desktop/latest`, `desktop/beta`, and `desktop/nightly` prefixes are left in
place so 0.6.x installs stop moving. Updates do not depend on GitHub. Unpackaged and unsigned builds stay quiet.
A build below the feed floor is forced to update (spec [0045](0045-shared-release.md)).

## User stories

- On launch (and periodically when automatic checks are on), I learn when a
  newer release is ready without hunting Release pages or holding a token.
- The download does not interrupt my work; I restart when I choose.
- If an agent run is still active, Maru warns before restarting for an update.
- In Settings → General → Updates I can pick Stable, Beta, or Nightly, check
  now, and turn automatic checks off.
- A Nightly or Beta build shows a clear channel label in Settings / About.
- `install.sh` and the stable DMG name keep working from the same
  host; `MARU_CHANNEL=nightly` / `beta` / legacy `dev` install from those feeds.

## Scope

| In | Out |
|---|---|
| `electron-updater` + generic provider on R2 (ADR 0011) | Windows |
| mac arm64 zip (+ keep DMG) | Linux desktop packages; unsigned / unpackaged update checks |
| `latest-mac.yml` + blockmaps on R2 (`desktop/<tag>/`, `desktop/0/latest/`, `desktop/0/beta/`, `desktop/0/nightly/`) plus `support.json` | Shipping a GitHub or R2 token in the repo or binary |
| Settings → Updates channel + automatic-check + sidebar update button | Forcing install while a run is active without warning |
| `desktop-dev-build` (Nightly) and `desktop-beta-build` CI (manual dispatch) | End-to-end update against a live R2 object in CI |
| Unit tests for update policy and channel/version logic | |

## Design

### Eligibility

Updates run only when packaged and release-shaped: a code-signed macOS app.
Otherwise status is
`disabled` and Settings explains that this build does not update.

### Channels and feeds

| Channel | Default | Feed URL | Who publishes | Version shape |
|---|---|---|---|---|
| Stable | yes | `…/desktop/0/latest` | `desktop-build` on a release tag | `X.Y.Z` (release-please) |
| Beta | opt-in | `…/desktop/0/beta` | `desktop-beta-build` (manual dispatch) | `<base>-beta.<n>` |
| Nightly | opt-in | `…/desktop/0/nightly` | `desktop-dev-build` (manual dispatch) | `<base>-nightly.<n>` |

`electron-builder.yml` declares the Stable URL for packaged releases:

```yaml
publish:
  provider: generic
  url: https://releases.maru.chaeyn.com/desktop/0/latest
```

Nightly CI overrides `-c.publish.url` to `…/desktop/0/nightly` and stamps the
app version as `<base>-nightly.<n>`. Beta does the same with `-beta.<n>` and
`…/desktop/0/beta`. New builds do not write `desktop/dev/`. Legacy
`MARU_CHANNEL=dev` still reads that frozen prefix.

#### Prerelease base

`scripts/desktop-channel-version.mjs` picks `<base>` before the build:

1. Start from the next minor of `apps/desktop/package.json` (`0.1.0` → `0.2.0`).
2. Read the feeds of the more stable channels (Nightly reads Beta and Stable
   `desktop/0/latest/`; Beta reads Stable). For every base published there, take
   its next patch (`0.2.0-beta.1` → `0.2.1`, Stable `0.1.0` → `0.1.1`).
3. `<base>` is the highest of these.

So once a base has a Beta or Stable out, Nightly moves to the next patch: after
`0.2.0-beta.1` the next Nightly is `0.2.1-nightly.1`, while Beta continues as
`0.2.0-beta.2` until Stable `0.2.0` ships, then moves to `0.2.1-beta.1`. When
release-please bumps the package to `0.2.0`, the floor becomes `0.3.0` and
both channels follow it. Because each step only raises the base, a Nightly is
always newer than every Beta and Stable already shipped.

#### Prerelease build number

`<n>` counts builds of one base version on one channel. The script reads the
channel feed's `latest-mac.yml`:

- A published version with the same base and channel gives `n + 1`, so `n`
  never goes down within a base and installed apps keep updating.
- A different base, or a clean HTTP 404, gives `1`. The first
  `0.2.1` Nightly is `0.2.1-nightly.1`.
- Any other response on any feed it reads, the channel's own or a more stable
  one (network error, 5xx, a feed without `version:`, or a channel feed base
  newer than the one being built) fails the job instead of guessing.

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
Stable users never read `desktop/0/beta` or `desktop/0/nightly`. Nightly builds are
labeled "Nightly build" when the installed version matches `-nightly.<digits>`
(or legacy `-dev.<digits>`). Beta builds match `-beta.<digits>`.

### Release-host layout

Tagged release (`desktop-build`):

- mac: zip, the versioned DMG named by the updater yml, stable `Maru-mac-arm64.dmg` + `.sha256`, `latest-mac.yml`, the zip blockmap, `support.json`. The DMG blockmap is not uploaded: the mac updater downloads the zip and uses only its blockmap
- Objects under `desktop/<tag>/` and overwrite `desktop/0/latest/`
- `<tag>` always starts with `v` (`desktop/v0.2.0-beta.2/`), also for a channel build whose
  version has none, because the installer asks for `desktop/v<version>/`
- Objects in a channel folder (`desktop/0/latest/`, `desktop/0/beta/`, `desktop/0/nightly/`)
  are uploaded with `Cache-Control: no-cache`, including `support.json`. Each build overwrites them, and a
  cached installer next to a fresh `.sha256` fails the installer's checksum

Nightly (`desktop-dev-build`, workflow file name kept for history):

- mac artifact shapes as above, version `<base>-nightly.<n>`
- Objects under `desktop/<version>/` and overwrite `desktop/0/nightly/`
- Never writes `desktop/0/latest/` or the old `desktop/dev/` mirror
- Concurrency group `desktop-dev-build` with `cancel-in-progress: true`
- Manual `workflow_dispatch` only; self-hosted labels stay `maru-mac` / `maru-ci`

Beta (`desktop-beta-build`):

- Same mac artifact shapes, version `<base>-beta.<n>`
- Objects under `desktop/<version>/` and overwrite `desktop/0/beta/` only
- Never writes `desktop/0/latest/` or `desktop/0/nightly/`
- Manual `workflow_dispatch` only (main or a release branch ref)

`scripts/publish-desktop-r2.sh <tag> mac [latest|nightly|beta]`
selects the feed prefix (`desktop/0/latest` by default). It does not mirror to `desktop/dev`. It ends with one line that
counts the objects and bytes it uploaded.

The GitHub Actions artifact of a build is a fallback only. It is uploaded when the
R2 publish step failed (R2 secrets absent included) or was skipped after a good
package, as in a `desktop-build` dispatch on a branch. It holds one DMG (the stable
name) with its `.sha256`, the zip, the zip blockmap, and the updater ymls.

After a successful Beta or Nightly publish, `scripts/prune-desktop-r2.mjs --channel
<beta|nightly> --keep 3` keeps the newest three `desktop/v<version>/` folders of that
pre-release channel. It never touches a stable `desktop/vX.Y.Z/` folder or anything
outside `desktop/v*-<channel>.<n>/`, and it never deletes a version that any
`desktop/0/<channel>/*.yml` names (its `version` field or any pre-release version in
its text). Without a feed yml it refuses to run. It is a dry run unless `--apply` is
passed; the workflows pass `--apply` only when the repository variable
`R2_PRUNE_APPLY` is `true`. A prune failure does not fail the build.

The script reads `url` and `path` from each updater yml it uploads (`latest-mac.yml`,
and `beta-mac.yml`, `nightly-mac.yml`, or `dev-mac.yml` when that file was built).
It uploads every named file from `apps/desktop/release/`. A name that is not a
single file in that directory fails the job. electron-builder lists
`Maru-<version>-arm64.dmg` next to the zip, so that DMG is uploaded too. The
stable installer name `Maru-mac-arm64.dmg` is a separate object.

Public `desktop-build` requires `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY_P8`,
`APPLE_API_KEY_ID`, and `APPLE_API_ISSUER`. If any are missing, the job fails.
It does not build an unsigned app. Beta and Nightly dispatches still package
unsigned when those secrets are absent. Those workflows are not the public
stable release. The release-day order is [docs/releasing.md](../releasing.md).

### Main process

- Channels under `updater:*` on the typed preload bridge.
- Preference: `userData/updater-settings.json` (`autoCheck` default true,
  `channel` default `stable`; older files without `channel` parse as Stable;
  `development` / `dev` map to Nightly).
- When eligible and `autoCheck`, check on ready, every 30 minutes, and on wake
  from sleep; always allow a manual check from Settings; re-check when the
  channel changes.
- `autoDownload` on; push status to the renderer (`checking`, `available`,
  `downloading`, `ready`, `not-available`, `error`, `disabled`).
- `restartToUpdate` updates the paired server first, then calls
  `quitAndInstall` after the renderer confirms (spec
  [0048](0048-joint-update.md)).

### UI

- Sidebar footer: as soon as an update is known (available, downloading,
  ready, an optional feed update, or app and server on different versions,
  spec [0048](0048-joint-update.md)), a primary cloud-download button takes
  the Connect apps slot. It is the only update control; there is no banner at
  the top of the window in any state. The tooltip is the version. One click
  turns the icon into a spinner and runs the check, download, and restart
  flow (spec [0045](0045-shared-release.md)). The spinner stays until the app
  quits. On failure the icon comes back and a dialog shows the error.
- Restart with active assistant or workspace runs opens a confirm dialog.
- Settings → General → Updates: channel segmented control (Stable / Beta /
  Nightly), automatic-check Switch, "Check for updates" button, short status
  line, and a Nightly or Beta build row when the installed version matches.
- Settings → General → About: version line; appends the channel label for
  Nightly / Beta installs.

### Installer

`install.sh` uses `MARU_CHANNEL=stable|beta|nightly|dev` when
`MARU_VERSION=latest` (default stable → `desktop/0/latest/`; `beta` →
`desktop/0/beta/`; `nightly` → `desktop/0/nightly/`; legacy `dev` →
`desktop/dev/`). An explicit `MARU_VERSION` still pins `desktop/<tag>/`.

### No GitHub dependency

Install and update traffic use R2 only.
No `GH_TOKEN` is required on user machines for desktop updates or `install.sh`.

## Test plan

- Unit-test eligibility, settings parse (including Development → Nightly
  migration), channel feed URLs / flags, Nightly/Beta version detection,
  version helpers (`desktop-channel-version.mjs`), active-run warning, and
  notice copy.
- Service tests: Stable / Beta / Nightly `setFeedURL`, no downgrade on channel
  switch, re-check on channel change.
- `npm run typecheck`, `lint`, `test`, `build` in the desktop workspace.
- `node --test scripts/release-feed-files.test.mjs`
- actionlint on the workflows; shellcheck on `scripts/*.sh`;
  `sh scripts/install.sh --dry-run`,
  `MARU_CHANNEL=nightly sh scripts/install.sh --dry-run`, and
  `MARU_CHANNEL=beta sh scripts/install.sh --dry-run`.
- Human: a signed mac install sees a check against R2; unsigned /
  `npm run dev` stays disabled (not required in cloud CI).
