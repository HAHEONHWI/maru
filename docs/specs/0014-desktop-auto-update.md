# 0014. Desktop auto-update from public R2 releases

- Status: accepted
- Milestone: M2
- Issue: #147
- Related: ADR [0011](../adr/0011-desktop-auto-update.md), spec [0007](0007-one-line-installer.md), PRODUCT.md §13.1

## Goal

The installed Maru desktop app (macOS arm64 and Linux x64 AppImage) checks the
public release host `https://releases.maru.chaeyn.com/desktop/latest`, downloads
a newer build in the background, and restarts into it after the user agrees.
The GitHub repo can stay private. Dev and unsigned builds stay quiet.

## User stories

- On launch (and periodically when automatic checks are on), I learn when a
  newer release is ready without hunting Release pages or holding a token.
- The download does not interrupt my work; I restart when I choose.
- If an agent run is still active, Maru warns before restarting for an update.
- In Settings → General I can check now and turn automatic checks off.
- `install.sh` and the stable DMG/AppImage names keep working from the same host.

## Scope

| In | Out |
|---|---|
| `electron-updater` + generic provider on R2 (ADR 0011) | Windows |
| mac arm64 zip (+ keep DMG) and Linux x64 AppImage | Unsigned / unpackaged update checks |
| `latest-mac.yml` / `latest-linux.yml` + blockmaps on R2 (`desktop/<tag>/` and `desktop/latest/`) | Shipping a GitHub or R2 token in the repo or binary |
| Settings → General controls + quiet "Restart to update" notice | Forcing install while a run is active without warning |
| Unit tests for update policy | End-to-end update against a live R2 object in CI |

## Design

### Eligibility

Updates run only when packaged and release-shaped: macOS code-signed app, or
Linux process started as an AppImage (`APPIMAGE`). Otherwise status is
`disabled` and Settings explains that this build does not update.

### Feed and assets

`electron-builder.yml` declares:

```yaml
publish:
  provider: generic
  url: https://releases.maru.chaeyn.com/desktop/latest
```

Packaging writes `app-update.yml` into the app. `desktop-build` uploads to R2
(and still attaches the same files to the GitHub Release):

- mac: zip, DMG, stable `Maru-mac-arm64.dmg` + `.sha256`, `latest-mac.yml`, blockmaps
- linux: AppImage, stable `Maru-linux-x86_64.AppImage` + `.sha256`, `latest-linux.yml`, blockmaps

Objects land under `desktop/<tag>/` and overwrite `desktop/latest/`.

### Main process

- Channels under `updater:*` on the typed preload bridge.
- Preference: `userData/updater-settings.json` (`autoCheck`, default true).
- When eligible and `autoCheck`, check on ready and every four hours; always
  allow a manual check from Settings.
- `autoDownload` on; push status to the renderer (`checking`, `available`,
  `downloading`, `ready`, `not-available`, `error`, `disabled`).
- `restartToUpdate` calls `quitAndInstall` after the renderer confirms.

### UI

- Quiet banner (same tone as the workspace layout notice): "Restart to update"
  with Restart / Dismiss when status is `ready`.
- Restart with active assistant or workspace runs opens a confirm dialog.
- Settings → General → Updates: automatic-check Switch, "Check for updates"
  button, short status line.

### Private repository

The source repo stays private. Public install and update traffic use R2 only.
No `GH_TOKEN` is required on user machines for desktop updates or `install.sh`.

## Test plan

- Unit-test eligibility, settings parse, active-run warning, and notice copy.
- `npm run typecheck`, `lint`, `test`, `build` in the desktop workspace.
- actionlint on the workflow; shellcheck on `scripts/*.sh`;
  `sh scripts/install.sh --dry-run`.
- Human: signed mac / AppImage install sees a check against R2; unsigned /
  `npm run dev` stays disabled (not required in cloud CI).
