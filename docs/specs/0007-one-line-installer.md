# 0007. One-line desktop installer

- Status: accepted (public R2 download; repo may stay private)
- Milestone: P (public alpha) / infra
- Issue: #47, #104, #126
- Related: PRODUCT.md §12-8, §14; ADR 0003 (desktop packaging); ADR [0011](../adr/0011-desktop-auto-update.md)

## Goal

Let a user install the Maru desktop app with one command. The public entry
point is hosted on the landing page; the script downloads a matching asset from
the public Cloudflare R2 host `https://releases.maru.chaeyn.com`, verifies a
SHA-256 checksum, and installs without sudo unless the user is asked and agrees.

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

## User stories

- I can install on macOS arm64 or Linux x86_64 without reading release notes.
- I can pin a version with `MARU_VERSION`, override the install directory with
  `MARU_INSTALL_DIR`, preview with `--dry-run`, and skip host tool installs with
  `--no-deps` (see [0022](0022-required-tools-setup.md)).
- A corrupted download fails closed when a checksum asset is present.
- Re-running the installer overwrites the previous install safely.
- Unsupported OS/arch fails with a clear message (no invented asset types).
- A private GitHub repo does not block install (no GitHub API or token).

## Scope

| In | Out |
|---|---|
| `scripts/install.sh` (POSIX `sh`) | Landing-page hosting of `install.sh` (coordinator) |
| Public R2 objects from `desktop-build` | Windows |
| Required `.sha256` verify for stable assets | `.deb` / `.tar` (not produced today) |
| shellcheck in CI | Gateway / server one-liner (separate later work) |
| README Install section + PRODUCT.md notes | In-app auto-update (spec [0014](0014-desktop-auto-update.md), ADR [0011](../adr/0011-desktop-auto-update.md)) |

## Design

### Public entry vs download source

- One-liner URL: `https://maru.chaeyn.com/install.sh` (landing page serves the
  file from this repo’s `scripts/install.sh`).
- Downloads: `https://releases.maru.chaeyn.com/desktop/<path>/`
  (`MARU_RELEASES_BASE` override).
- Version: `MARU_VERSION` (`latest` or a tag such as `v0.2.1` / `0.2.1` →
  `desktop/v0.2.1/`).
- Channel: when `MARU_VERSION=latest`, `MARU_CHANNEL=stable` (default) selects
  `desktop/latest/`; `beta` / `nightly` select those feeds; legacy `dev`
  still selects `desktop/dev/` (Nightly mirror; see
  spec [0014](0014-desktop-auto-update.md)).
- No `GH_TOKEN` / GitHub API.

### Assets the release workflow produces

`desktop-build` (on `release: published`) attaches to the GitHub Release and
publishes to R2 (`desktop/<tag>/` and `desktop/latest/`):

| Platform | electron-builder name (example) | Stable name + checksum |
|---|---|---|
| macOS arm64 | `Maru-<ver>-arm64.dmg`, `Maru-<ver>-arm64-mac.zip` | `Maru-mac-arm64.dmg` + `.sha256` |
| Linux x86_64 | `Maru-<ver>.AppImage` | `Maru-linux-x86_64.AppImage` + `.sha256` |

Also on R2 for auto-update: `latest-mac.yml` / `latest-linux.yml` and blockmaps.

Not produced (installer must refuse with a clear error): macOS x64, Linux
arm64, `.deb`, `.tar`.

The installer downloads the stable name and its `.sha256` companion.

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
plan (and probes the asset URL) and exits before download. After a successful
install (and in dry-run as a plan), the script installs missing required host
tools such as `tmux` unless `--no-deps` is set ([0022](0022-required-tools-setup.md)).

### CI

After desktop packaging, copy versioned electron-builder outputs to the stable
names above, write matching `.sha256` files, upload them as workflow artifacts,
attach them to the GitHub Release, and sync them to R2 with
`scripts/publish-desktop-r2.sh` (S3 API + R2 secrets).

## Security

- Fail closed on checksum mismatch.
- Do not execute downloaded content before checksum verification (AppImage is
  only made executable after verify; DMG is only attached after verify).
- Script contains no secrets; landing page and R2 are HTTPS.

## Test plan

- `sh -n scripts/install.sh`
- `shellcheck scripts/*.sh` (CI and local when available)
- `sh scripts/install.sh --dry-run` on a supported host
- Unsupported OS/arch prints a clear error
