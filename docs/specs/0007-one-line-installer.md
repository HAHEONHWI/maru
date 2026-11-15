# 0007. One-line desktop installer

- Status: accepted (with first implementation)
- Milestone: P (public alpha) / infra
- Issue: #47
- Related: PRODUCT.md §12-8, §14; ADR 0003 (desktop packaging)

## Goal

Let a user install the Maru desktop app with one command that downloads a
stable-named artifact from the public distribution host, verifies a SHA-256
checksum, and installs without sudo.

```sh
curl -fsSL https://maru.chaeyn.com/install.sh | sh
```

## User stories

- I can install on macOS arm64 or Linux x86_64 without reading release notes.
- I can pin a version with `MARU_VERSION` or point at a mirror with `MARU_BASE_URL`.
- A corrupted download fails closed; the script never installs a mismatched file.
- Re-running the installer overwrites the previous install safely.

## Scope

| In | Out |
|---|---|
| `scripts/install.sh` (POSIX `sh`) | Cloudflare / host upload (coordinator owns hosting) |
| Stable-named CI artifacts + `.sha256` | Windows |
| shellcheck in CI | Gateway / server one-liner (separate later work) |
| README + PRODUCT.md distribution notes | Auto-update inside the app |

## Design

### URLs

- Base: `MARU_BASE_URL` (default `https://maru.chaeyn.com`)
- Version segment: `MARU_VERSION` (default `latest`)
- Artifact: `$MARU_BASE_URL/download/$MARU_VERSION/<stable-name>`
- Checksum: same path with `.sha256` suffix

Stable names:

- macOS arm64: `Maru-mac-arm64.dmg`
- Linux x86_64: `Maru-linux-x86_64.AppImage`

### Install targets

- macOS: attach DMG with `hdiutil attach -nobrowse`, copy `Maru.app` to
  `/Applications` (fallback `~/Applications` if not writable), detach, print open hint.
- Linux: copy AppImage to `~/.local/bin/maru`, `chmod +x`.

No sudo. Temp files via `mktemp` + `trap` cleanup. `set -eu`.

### CI

After desktop packaging, copy versioned electron-builder outputs to the stable
names above, write matching `.sha256` files, and upload them as workflow
artifacts. Do not upload to Cloudflare from this workflow.

## Security

- Fail closed on checksum mismatch or missing checksum file.
- Do not execute downloaded content before checksum verification (AppImage is
  only made executable after verify; DMG is only attached after verify).
- Script contains no secrets; distribution host is HTTPS.

## Test plan

- `sh -n scripts/install.sh`
- `shellcheck scripts/*.sh` (CI and local when available)
- Local fake HTTP server: matching SHA-256 succeeds; mismatched SHA-256 exits non-zero
- Unsupported OS/arch prints a clear error
