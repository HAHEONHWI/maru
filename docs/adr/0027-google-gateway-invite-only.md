# 0027. The hosted Google gateway is invite-only

- Status: accepted
- Date: 2026-12-02
- Issue: #1347

## Context

The catalog Gmail, Google Calendar, and Google Drive connectors pointed at the maintainer's hosted gateway (`workers/google-mcp`, [ADR 0018](0018-google-mcp-gateway.md)). Any Maru install could register by dynamic client registration and sign in through it. The owner wants to host the gateway only for a few invited people. Everyone else brings their own Google client or hosts the gateway.

## Decision

1. **No hosted URL by default.** The catalog gateway connectors point at a placeholder address on the reserved `.invalid` domain, which never resolves. A fresh install reaches a gateway only after the person types its URL or opens an invite link.
2. **The gateway is chosen per connection.** A gateway connection keeps the gateway's issuer (`connections.issuer`, already stored by the OAuth sign-in). The server calls `<issuer>/mcp/<product>` for it. No new column, no new protocol method.
3. **The gateway admits only allow-listed accounts.** After Google sign-in, `/callback` compares the verified email with an allow list in the Worker's KV and issues no grant for an account that is not on it. The token endpoint and the MCP routes check the list again, so removing an account stops its grants at once. The list holds SHA-256 hashes of the normalised email or `@domain`, not the addresses.
4. **The owner manages the list with a script** (`workers/google-mcp/scripts/allow-list.mjs`) over Wrangler's KV commands. Removing an entry also deletes the grants recorded for it. There is no admin route on the Worker.

## Consequences

- An invited person pastes the gateway URL into Connect apps, or opens `maru://connect/google?gateway=<url>`.
- Existing gateway connections keep working without a new sign-in when their account is on the list.
- A self-hoster deploys `workers/google-mcp` to their own Cloudflare account and adds their own account to its list ([guide](../self-hosting-google-gateway.md)).
- An unsalted hash hides addresses from a casual read of KV but not from someone who guesses them.
- The design is spec [0046](../specs/0046-google-mcp-gateway.md), section "Gateway access".
