# 0014. Desktop auto-update from public R2 releases

- Status: accepted
- Milestone: M2
- Issue: #147, #169
- Related: ADR [0011](../adr/0011-desktop-auto-update.md), spec [0007](0007-one-line-installer.md), PRODUCT.md §13.1

## Goal

The installed Maru desktop app (macOS arm64 and Linux x64 AppImage) checks a
public release host feed, downloads a newer build in the background, and
restarts into it after the user agrees. Stable uses
`https://releases.maru.chaeyn.com/desktop/latest`. An opt-in Development
channel uses `…/desktop/dev` for signed builds from `main`. The GitHub repo can
stay private. Unpackaged and unsigned builds stay quiet.

## User stories

- On launch (and periodically when automatic checks are on), I learn when a
  newer release is ready without hunting Release pages or holding a token.
- The download does not interrupt my work; I restart when I choose.
- If an agent run is still active, Maru warns before restarting for an update.
- In Settings → General → Updates I can pick Stable or Development, check now,
  and turn automatic checks off.
- A Development build shows a clear "Development build" label in Settings /
  About.
- `install.sh` and the stable DMG/AppImage names keep working from the same
  host; `MARU_CHANNEL=dev` installs from the development feed.

## Scope

| In | Out |
|---|---|
| `electron-updater` + generic provider on R2 (ADR 0011) | Windows |
| mac arm64 zip (+ keep DMG) and Linux x64 AppImage | Unsigned / unpackaged update checks |
| `latest-mac.yml` / `latest-linux.yml` + blockmaps on R2 (`desktop/<tag>/`, `desktop/latest/`, `desktop/dev/`) | Shipping a GitHub or R2 token in the repo or binary |
| Settings → Updates channel + automatic-check + quiet "Restart to update" notice | Forcing install while a run is active without warning |
| `desktop-dev-build` CI from main (paths filter, cancel-in-progress) | End-to-end update against a live R2 object in CI |
| Unit tests for update policy and channel/version logic | |

## Design

### Eligibility

Updates run only when packaged and release-shaped: macOS code-signed app, or
Linux process started as an AppImage (`APPIMAGE`). Otherwise status is
`disabled` and Settings explains that this build does not update.

### Channels and feeds

| Channel | Default | Feed URL | Who publishes |
|---|---|---|---|
| Stable | yes | `…/desktop/latest` | `desktop-build` on a release tag |
| Development | opt-in | `…/desktop/dev` | `desktop-dev-build` on push to `main` (app paths) |

`electron-builder.yml` declares the Stable URL for packaged releases:

```yaml
publish:
  provider: generic
  url: https://releases.maru.chaeyn.com/desktop/latest
```

Development CI overrides `-c.publish.url` to `…/desktop/dev` and stamps the
app version as `<next-minor>-dev.<github.run_number>` (for example
`0.5.0-dev.42` when the package is `0.4.0`).

At runtime the main process calls `setFeedURL` from the saved channel. Flags:

- Stable: `allowPrerelease=false`, `allowDowngrade=false`
- Development: `allowPrerelease=true`, `allowDowngrade=false`

Switching Development → Stable therefore does **not** install an older stable
build. The next Stable offer is the first tagged release that is newer than the
current version (semver: `0.5.0` > `0.5.0-dev.N`).

Stable users never read `desktop/dev`. Development builds are labeled
"Development build" when the installed version matches `-dev.<digits>`.

### Release-host layout

Tagged release (`desktop-build`):

- mac: zip, DMG, stable `Maru-mac-arm64.dmg` + `.sha256`, `latest-mac.yml`, blockmaps
- linux: AppImage, stable `Maru-linux-x86_64.AppImage` + `.sha256`, `latest-linux.yml`, blockmaps
- Objects under `desktop/<tag>/` and overwrite `desktop/latest/`

Development (`desktop-dev-build`):

- Same artifact shapes, version `<next-minor>-dev.<run_number>`
- Objects under `desktop/<version>/` and overwrite `desktop/dev/` only
- Never writes `desktop/latest/`
- Concurrency group `desktop-dev-build` with `cancel-in-progress: true`
- Paths filter skips docs-only changes

`scripts/publish-desktop-r2.sh <tag> <mac|linux> [latest|dev]` selects the feed
prefix (`latest` default).

### Main process

- Channels under `updater:*` on the typed preload bridge.
- Preference: `userData/updater-settings.json` (`autoCheck` default true,
  `channel` default `stable`; older files without `channel` parse as Stable).
- When eligible and `autoCheck`, check on ready and every four hours; always
  allow a manual check from Settings; re-check when the channel changes.
- `autoDownload` on; push status to the renderer (`checking`, `available`,
  `downloading`, `ready`, `not-available`, `error`, `disabled`).
- `restartToUpdate` calls `quitAndInstall` after the renderer confirms.

### UI

- Quiet banner (same tone as the workspace layout notice): "Restart to update"
  with Restart / Dismiss when status is `ready`.
- Restart with active assistant or workspace runs opens a confirm dialog.
- Settings → General → Updates: channel segmented control (Stable /
  Development), automatic-check Switch, "Check for updates" button, short
  status line, and a "Development build" row when the installed version is a
  development build.
- Settings → General → About: version line; appends "Development build" for
  `-dev.N` installs.

### Installer

`install.sh` uses `MARU_CHANNEL=stable|dev` when `MARU_VERSION=latest` (default
stable → `desktop/latest/`; `dev` → `desktop/dev/`). An explicit `MARU_VERSION`
still pins `desktop/<tag>/`.

### Private repository

The source repo stays private. Public install and update traffic use R2 only.
No `GH_TOKEN` is required on user machines for desktop updates or `install.sh`.

## Test plan

- Unit-test eligibility, settings parse, channel feed URLs / flags,
  development-version detection, active-run warning, and notice copy.
- Service tests: Stable vs Development `setFeedURL`, no downgrade on channel
  switch, re-check on channel change.
- `npm run typecheck`, `lint`, `test`, `build` in the desktop workspace.
- actionlint on the workflows; shellcheck on `scripts/*.sh`;
  `sh scripts/install.sh --dry-run` and `MARU_CHANNEL=dev sh scripts/install.sh --dry-run`.
- Human: signed mac / AppImage install sees a check against R2; unsigned /
  `npm run dev` stays disabled (not required in cloud CI).
