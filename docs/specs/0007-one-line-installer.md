# 0007. One-line desktop installer

- Status: accepted (GitHub-release download)
- Milestone: P (public alpha) / infra
- Issue: #47, #104, #126
- Related: PRODUCT.md §12-8, §14; ADR 0003 (desktop packaging)

## Goal

Let a user install the Maru desktop app with one command. The public entry
point is hosted on the landing page; the script downloads a matching GitHub
Release asset from `chaeyn/maru`, verifies a SHA-256 checksum when the release
publishes one, and installs without sudo unless the user is asked and agrees.

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

## User stories

- I can install on macOS arm64 or Linux x86_64 without reading release notes.
- I can pin a version with `MARU_VERSION`, override the install directory with
  `MARU_INSTALL_DIR`, and preview with `--dry-run`.
- A corrupted download fails closed when a checksum asset is present.
- Re-running the installer overwrites the previous install safely.
- Unsupported OS/arch fails with a clear message (no invented asset types).

## Scope

| In | Out |
|---|---|
| `scripts/install.sh` (POSIX `sh`) | Cloudflare / host upload (coordinator owns serving `install.sh`) |
| GitHub Release assets from `desktop-build` | Windows |
| Optional `.sha256` verify when published on the release | `.deb` / `.tar` (not produced today) |
| shellcheck in CI | Gateway / server one-liner (separate later work) |
| README Install section + PRODUCT.md notes | In-app auto-update (spec [0014](0014-desktop-auto-update.md), ADR [0011](../adr/0011-desktop-auto-update.md)) |

## Design

### Public entry vs download source

- One-liner URL: `https://maru.chaeyn.com/install.sh` (landing page serves the
  file from this repo’s `scripts/install.sh`).
- Downloads: GitHub Releases API for `chaeyn/maru` (`MARU_REPO` override).
- Version: `MARU_VERSION` (`latest` or a tag such as `v0.2.1` / `0.2.1`).
- Optional `GH_TOKEN` / `GITHUB_TOKEN` for private-repo API and asset downloads.

### Assets the release workflow produces

`desktop-build` (on `release: published`) attaches:

| Platform | electron-builder name (example) | Stable name + checksum |
|---|---|---|
| macOS arm64 | `Maru-<ver>-arm64.dmg`, `Maru-<ver>-arm64-mac.zip` | `Maru-mac-arm64.dmg` + `.sha256` |
| Linux x86_64 | `Maru-<ver>.AppImage` | `Maru-linux-x86_64.AppImage` + `.sha256` |

Not produced (installer must refuse with a clear error): macOS x64, Linux
arm64, `.deb`, `.tar`.

The installer prefers the stable name when present, else the versioned
electron-builder name. Checksum verify runs only when a matching `.sha256`
asset exists on the same release.

### Install targets

- macOS: attach DMG with `hdiutil attach -nobrowse`, copy `Maru.app` to
  `/Applications` (or `MARU_INSTALL_DIR`, else `~/Applications` if
  `/Applications` is not writable), detach, print open hint.
- Linux: copy AppImage to `~/.local/bin/maru` (or `MARU_INSTALL_DIR/maru`),
  `chmod +x`. AppImages need `libfuse.so.2`. When that library is missing,
  the installer runs `--appimage-extract`, installs `maru.AppDir` next to the
  binary, and writes a small `maru` launcher that execs `AppRun`. If extract
  fails, it prints a one-line fix (`sudo apt install libfuse2t64` /
  `libfuse2`). `--dry-run` reports extract vs direct install.

No silent sudo. If the destination is not writable and stdin is a TTY, ask
before using `sudo`; otherwise fail and suggest `MARU_INSTALL_DIR`.
Temp files via `mktemp` + `trap` cleanup. `set -eu`. `--dry-run` prints the
plan and exits before download.

### CI

After desktop packaging, copy versioned electron-builder outputs to the stable
names above, write matching `.sha256` files, upload them as workflow artifacts,
and attach both versioned and stable (+ checksum) files to the GitHub Release.

## Security

- Fail closed on checksum mismatch when a checksum asset is present.
- Do not execute downloaded content before checksum verification when a
  checksum is present (AppImage is only made executable after verify; DMG is
  only attached after verify).
- Script contains no secrets; GitHub and the landing page are HTTPS.

## Test plan

- `sh -n scripts/install.sh`
- `shellcheck scripts/*.sh` (CI and local when available)
- `sh scripts/install.sh --dry-run` on a supported host (resolves release or
  fails with a clear missing-release message)
- Unsupported OS/arch prints a clear error
