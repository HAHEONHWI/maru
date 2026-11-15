# 0008. Gateway connection settings

- Status: accepted (with first implementation)
- Milestone: P (public alpha) / desktop
- Issue: #51 (URL + token), #57 (Cloudflare Access)
- Related: PRODUCT.md §4 (security), §5.1 (external access), spec 0001 (assistant panel), spec 0003 (approvals), ADR 0006

## Goal

Let a user point the desktop app at any OpenClaw Gateway, such as a home server reached over Cloudflare Tunnel + Access or an SSH tunnel, from Settings. No environment variables and no restart.

## Problem

The app read the Gateway token from `OPENCLAW_GATEWAY_TOKEN` or from `~/.openclaw/openclaw.json`. On a client Mac that file holds the token of a different, local Gateway, so the home-server connection failed. The approvals module read only the environment and showed "token missing". Finder and Dock launches do not inherit shell variables, so the workaround needed `open --env` or `launchctl`.

A Gateway published as `wss://` behind Cloudflare Access also needs the Access service token headers on every WebSocket upgrade. Those credentials belong in the same connection settings, encrypted like the Gateway token.

## User stories

- I enter the Gateway URL and token once in Settings, test them, and save. The assistant and approvals reconnect right away.
- I can replace or clear the token, but I can never read it back from the UI.
- For a remote Gateway behind Cloudflare Access, I also save the Access Client ID and Client Secret. Test connection tells me when Access rejected the request, when Gateway auth failed, or when the host is unreachable.
- When the app has no working connection, I see what to do instead of a blank window.

## Scope

| In | Out |
| --- | --- |
| One main-process connection module for the assistant and approvals | Several saved Gateways or profiles |
| Token and optional Cloudflare Access pair in Electron `safeStorage`, encrypted at rest | Password auth |
| Settings → Connection: URL, token, Access Client ID/Secret, Test connection, Save, live status | Starting or managing an SSH tunnel from the app |
| Connect empty state in the main window | Plain-text storage when the OS has no keyring |
| Access headers on `wss://` non-loopback WebSocket upgrades | Sending Access headers to loopback or `ws://` URLs |

## Design

### Resolution order

The main process resolves `{ url, token, cloudflareAccess, source }` in this order:

1. **Saved settings.** When saved, they win as a unit. A cleared token or Access field stays cleared and never falls back.
2. **Environment.** `MARU_GATEWAY_URL`, `OPENCLAW_GATEWAY_TOKEN`, and optional `MARU_CF_ACCESS_CLIENT_ID` / `MARU_CF_ACCESS_CLIENT_SECRET` (both Access vars required together).
3. **Local OpenClaw config.** The `gateway.auth.token` in `~/.openclaw/openclaw.json`, only when the URL is loopback and nothing is saved.

The default URL is `ws://127.0.0.1:18789`. "Keep" in a draft keeps the saved secret. It keeps an environment or local secret only while the URL stays the same, so a local token never follows a remote URL.

### Storage

`userData/gateway-connection.json` (mode 0600) holds `{ version, url, token, cfAccessClientId, cfAccessClientSecret }`. Secret fields are the base64 output of `safeStorage.encryptStringAsync`, which the macOS Keychain backs. When `safeStorage` reports no encryption, saving a secret fails with a clear message, and the Connection section says the OS has no secure storage. See ADR 0006.

### Cloudflare Access headers

When both Access credentials are set and the Gateway URL is `wss://` and not loopback, the Node bridge passes `CF-Access-Client-Id` and `CF-Access-Client-Secret` as `edgeAuthHeaders` on the WebSocket upgrade (via `@openclaw/gateway-client`). Loopback and `ws://` URLs never receive them.

### IPC

Typed channels in `src/shared/connection.ts`:

| Channel | Direction | Payload |
| --- | --- | --- |
| `connection:get` | renderer → main | returns `ConnectionView` |
| `connection:save` | renderer → main | `{ url, token, cfAccessClientId, cfAccessClientSecret }` → `SaveResult` |
| `connection:test` | renderer → main | same draft → `ok \| auth-failed \| access-rejected \| pairing-required \| unreachable \| invalid` |
| `connection:changed` | main → renderer | `ConnectionView` |

`ConnectionView` is `{ url, hasToken, hasCfAccessClientId, hasCfAccessClientSecret, source, status, canSaveToken }`. Secrets go from renderer to main only on save or test, and main never sends them back. Save and test accept calls only from the main window.

### Reconnect

Every save fires a config change. The assistant service drops its bridge and connects with the new settings. Approvals dispose their service and bridge and open new ones. The app does not restart.

### Test connection

Test opens a throwaway bridge with the draft settings and waits up to 8 s. A pause with `EDGE_ACCESS_REJECTED` means Cloudflare Access rejected the upgrade (HTTP 302 to `*.cloudflareaccess.com`, 401, or 403). A pause with an `AUTH_*` detail code means Gateway authentication failed. A socket close or no answer means unreachable.

### UI

DESIGN.md covers the Connection form (including the Cloudflare Access card), the connect empty state, and the connection banner link.

## Security and approvals

- The Gateway token and Access pair never reach the renderer, logs, or the settings file in plain text.
- Saving connection settings is a local, reversible change, so it does not go through the approval path.

## Test plan

- Unit: resolution order, save and clear with a mock `safeStorage`, restart read-back, the keep-secret rule, no secure storage, Access header gating for loopback/`ws://`, Access-rejected vs auth-failed probe results, the reconnect on save, and an IPC test that no reply or push carries secrets.
- Renderer: the empty state opens Connection settings, save sends a replace or clear draft, Access fields save, and an invalid URL disables Save.
- Live: the built app under xvfb against a real Access-published Gateway. Save through Settings, then reach connected and complete one chat round trip. Confirm Test reports Access rejected without the Access pair.

## Open questions

- Linux hosts without a keyring cannot save secrets. An opt-in for Electron's plain-text backend could come later if someone needs it.
