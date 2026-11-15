# 0006. Gateway token storage

- Status: accepted
- Date: 2026-11-15
- Updated: 2026-11-15 (Cloudflare Access pair, issue #57; device identity, issue #60)

## Context

Spec 0008 lets the user save a Gateway URL and token in the desktop app. The token grants operator access to the Gateway, so it needs protection at rest and must stay out of the renderer. PRODUCT.md §4 already says device credentials live in the Keychain or the Electron main process only.

PRODUCT.md §5.1 also requires per-device Cloudflare Access service tokens for native clients that reach a Gateway published behind Cloudflare Tunnel + Access. Those credentials need the same at-rest protection as the Gateway token.

## Decision

1. Store the Gateway token and the optional Cloudflare Access Client ID / Client Secret as Electron `safeStorage` blobs (async API) in `userData/gateway-connection.json` with mode 0600. On macOS the Keychain backs the key.
2. When `safeStorage` reports no encryption, refuse to save any of these secrets. Do not fall back to Electron's plain-text backend.
3. Only the main process decrypts secrets. The renderer sees `{ url, hasToken, hasCfAccessClientId, hasCfAccessClientSecret, source, status, canSaveToken }`.
4. Saved settings win over the environment. The local OpenClaw config token is used only for a loopback URL with nothing saved. Access credentials from `MARU_CF_ACCESS_CLIENT_ID` / `MARU_CF_ACCESS_CLIENT_SECRET` apply only when nothing is saved.
5. Access headers are attached only for `wss://` non-loopback Gateway URLs.
6. The device identity private key and Gateway-issued device tokens use the same `safeStorage` sealing in `userData/gateway-device.json` (mode 0600). They replace the bridge's earlier plain-text `~/.config/maru/openclaw/` files for the desktop app. Device tokens are keyed by Gateway origin and role. Without secure storage the identity lives in memory for one run and nothing is written.

## Consequences

- No new dependency. `keytar` and similar native modules are not needed.
- A Linux desktop without a keyring daemon cannot save secrets. It can still use environment variables.
- macOS can ask for Keychain access the first time the app reads a secret.
- A blob made on one machine does not decrypt on another, so the settings file does not move with a backup restore. The user enters secrets again.
- A restored or undecryptable device file yields a new device identity, so a remote Gateway asks for approval once more. The old device stays in `openclaw devices list` until the owner removes it.
