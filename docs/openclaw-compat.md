# OpenClaw compatibility

> OpenClaw is being replaced by Maru Server ([ADR 0013](adr/0013-replace-openclaw-with-maru-server.md)). This table stays accurate until the switch-over phase of [spec 0026](specs/0026-maru-server.md) deletes the bridge and this file.

This table records which OpenClaw version each Maru component has been verified against. Upgrade the
pinned client packages and the Gateway together, as [PRODUCT.md §7](PRODUCT.md) and
[ADR 0002](adr/0002-foundational-decisions.md) require.

| Maru component | Version | `@openclaw/gateway-client` | `@openclaw/gateway-protocol` | Gateway | Wire protocol | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| `packages/openclaw-bridge` | 0.1.0 | 2026.11.3 | 2026.11.3 | 2026.11.3 (847611d) | 4 | 2026-11-15 |

## Why 2026.11.3 and not 2026.8.1

The upstream guide `docs/gateway/clients.md` shipped with OpenClaw 2026.11.3 still names
`2026.8.1` as the "verified stable" client release. The home server runs Gateway `2026.11.3`,
and npm publishes both client packages at `2026.11.3`. The same guide says package versions
follow the release train and must be pinned and tested together with the Gateway. We therefore
pin `2026.11.3` exactly.

## What "verified" covers

- Unit tests for the bridge pass against the pinned packages.
- The smoke CLI (`npm run smoke` in `packages/openclaw-bridge`) reaches the local Gateway over
  both the Node and browser transports. It answers `connect.challenge` and reports the Gateway's
  structured connect result.
- A full chat round trip needs the shared Gateway token for bootstrap pairing. The bridge PR
  records whether that run happened.

## Upgrade checklist

1. Read the OpenClaw changelog for wire-protocol changes.
2. Bump both packages to the same exact version in `packages/openclaw-bridge/package.json`.
3. Upgrade the Gateway to that version.
4. Run `npm run typecheck && npm run lint && npm test && npm run smoke` in `packages/openclaw-bridge`.
5. Add a row to the table above.
