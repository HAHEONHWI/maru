# 0006. Gateway token storage

- Status: accepted
- Date: 2026-11-15

## Context

Spec 0008 lets the user save a Gateway URL and token in the desktop app. The token grants operator access to the Gateway, so it needs protection at rest and must stay out of the renderer. PRODUCT.md §4 already says device credentials live in the Keychain or the Electron main process only.

## Decision

1. Store the token as an Electron `safeStorage` blob (async API) in `userData/gateway-connection.json` with mode 0600. On macOS the Keychain backs the key.
2. When `safeStorage` reports no encryption, refuse to save a token. Do not fall back to Electron's plain-text backend.
3. Only the main process decrypts the token. The renderer sees `{ url, hasToken, source, status, canSaveToken }`.
4. Saved settings win over the environment. The local OpenClaw config token is used only for a loopback URL with nothing saved.

## Consequences

- No new dependency. `keytar` and similar native modules are not needed.
- A Linux desktop without a keyring daemon cannot save a token. It can still use `OPENCLAW_GATEWAY_TOKEN`.
- macOS can ask for Keychain access the first time the app reads the token.
- A blob made on one machine does not decrypt on another, so the settings file does not move with a backup restore. The user enters the token again.
