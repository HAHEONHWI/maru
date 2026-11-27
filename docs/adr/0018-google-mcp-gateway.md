# 0018. Maru hosts the Google MCP gateway

- Status: superseded by [0019](0019-google-workspace-mcp.md)
- Date: 2026-11-25

## Context

Gmail, Calendar, and Drive have to connect from the catalog with one Google sign-in and no typed client id (issue #847, decided 2026-11-25). A vendor MCP server that fits that flow was not available for a personal account. The gateway has to be both the OAuth server Maru signs in to and the MCP server that calls Google.

The Google client id and secret belong to one Cloud project the owner controls. They must not be committed. Gmail and Drive scopes are restricted, so those two products stay on the consent screen's test users until the assessment. Calendar uses sensitive scopes.

## Decision

1. **Maru hosts the gateway** at `https://maru.chaeyn.com` for `/mcp/gmail`, `/mcp/calendar`, and `/mcp/drive`. The catalog connectors use those URLs with `auth: oauth` and no fields. The stdio bridge stays for a user who brings their own client.
2. **No Google client id, client secret, or account id is stored in the repository.** The owner sets them as Worker secrets and creates the Cloud project, the consent screen, the OAuth client, and the Cloudflare account outside git.
3. **Google tokens live only in encrypted grant props.** The props key is wrapped by a key derived from the token Maru holds. KV without that token cannot read the Google access token or refresh token. There is no user database.
4. **No new dependency.** The Worker implements the OAuth 2.1 surface Maru already speaks and the grant-encryption rule above. That storage rule matches what `@cloudflare/workers-oauth-provider` documents. This repository does not import or vendor that library. Tests run against fakes in Node.

The design is spec [0046](../specs/0046-google-mcp-gateway.md).

## Consequences

- A fresh catalog connection needs a Google sign-in and no pasted secret.
- Gmail and Drive work only for test users until the restricted-scope assessment is finished.
- Deploy uses the Wrangler config in `workers/google-mcp`. Wrangler itself is not a package dependency.
- The shared tool module is `catalog/google/server/tools.mjs`, so the bridge and the Worker cannot drift.
- The catalog lists three plugins (`gmail`, `google-calendar`, and `google-drive`) that share `catalog/google/server/tools.mjs`.
