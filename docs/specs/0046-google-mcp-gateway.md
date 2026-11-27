# 0046. Google MCP gateway

- Status: accepted
- Date: 2026-11-25
- Issue: #847

## Goal

A fresh Maru connects Gmail, Calendar, and Drive from the catalog with one Google sign-in and no fields to type. The gateway is both the OAuth server Maru signs in to and the MCP server that calls Google.

Decided 2026-11-25: all three products ship. Gmail and Drive stay limited to the Google consent screen's test users (at most 100) until the restricted-scope assessment is done. Calendar uses sensitive scopes.

## Architecture

Maru speaks MCP OAuth (dynamic registration, PKCE S256, loopback redirect `/oauth/callback`) to the gateway. The gateway speaks Google OAuth with one shared client that is not in this repository. Maru then calls MCP with the gateway token. The gateway calls Gmail, Calendar, and Drive with the Google access token.

```text
Maru -- MCP OAuth, PKCE, loopback --> gateway -- Google OAuth --> accounts.google.com
Maru -- MCP, gateway token --> gateway -- REST, Google access token --> Gmail, Calendar, Drive
```

The Worker lives in `workers/google-mcp`. It does not depend on `@cloudflare/workers-oauth-provider` or on Wrangler. The OAuth 2.1 surface Maru already speaks, and the grant-encryption rule below, are implemented here. `wrangler.jsonc` is the deploy config the owner runs later.

Public host: `https://google.maru.chaeyn.com`.

| Path | Role |
| --- | --- |
| `/.well-known/oauth-authorization-server` | Authorization server metadata |
| `/.well-known/oauth-protected-resource/mcp/{product}` | Protected resource metadata |
| `/register` | Dynamic client registration |
| `/authorize` | Consent, then Google |
| `/token` | Gateway access and refresh tokens |
| `/callback` | Google's redirect |
| `/mcp/gmail`, `/mcp/calendar`, `/mcp/drive` | Streamable HTTP MCP |
| `/privacy` | What the gateway stores |
| `/oauth/client-metadata.json` | Maru's OAuth client metadata document (#954) |

`{product}` is `gmail`, `calendar`, or `drive`. Those connector ids do not change.

`/oauth/client-metadata.json` is not part of the Google flow. It is the document whose URL Maru sends as its client id to other services' authorization servers, such as Notion's (spec [0028](0028-connectors.md) §4.1). The Worker builds it from its issuer, so its `client_id` is always its own URL. It needs no secret and no configuration, answers with CORS, and may be cached for an hour.

A Slack broker on the gateway (endpoints that hold the Slack client secret and return tokens to Maru over the same registration and PKCE flow, with the Slack app redirect `https://google.maru.chaeyn.com/callback/slack`) was proposed in #954 and is not built. Slack still uses the user's own Slack app.

## Scopes

Each connector asks only for its own scopes, plus `openid` and `email` so the grant can be told apart.

| Product | Google scopes | Why |
| --- | --- | --- |
| Gmail | `gmail.readonly`, `gmail.compose`, `gmail.send` | Read, draft, and send. Not `mail.google.com` and not `gmail.modify`. Restricted until the assessment. |
| Calendar | `calendar.events`, `calendar.readonly` | Events, plus calendar list. Not the broad `auth/calendar` scope. Sensitive. |
| Drive | `auth/drive` | The tools address files by id. `drive.file` cannot see those files. Restricted until the assessment. |

The gateway token's scope is the short product name, not the Google scope string.

## Storage

There is no user database. Cloudflare KV holds dynamic clients, short-lived transactions and authorization codes, and grants. A Google access token and refresh token live only inside the grant's encrypted props.

The props key is random per grant. KV stores that key wrapped with a key derived from the token Maru holds (HKDF-SHA256, then AES-GCM with a random IV). A dump of KV cannot be opened without that token. Token and code lookups use SHA-256 hashes, not the raw values.

Gateway access tokens last one hour. Gateway refresh tokens last 30 days. Refreshing Maru's token refreshes the Google access token when it is near expiry. A Google `invalid_grant` deletes the grant and is returned as `invalid_grant`, so Maru asks the user to sign in again. A network or `5xx` failure keeps the grant and returns `temporarily_unavailable`.

`/register` allows 10 requests per minute per IP. `/authorize` allows 30. The IP is hashed before it is used as a KV key. A bad counter fails closed.

Dynamic registration accepts only `http` loopback (`127.0.0.1` or `localhost`, any port, path `/oauth/callback`). PKCE S256 is required. The consent page names the Maru client and the Google ability, and an approved-client cookie skips that page on a later sign-in. It still redirects to Google. The page does not show the Google client id.

The Google authorize URL sets `prompt` to `select_account consent` and `include_granted_scopes` to `false`, so a second sign-in can pick a different account and does not reuse the first grant. Each sign-in stores a new grant. The token response includes `email` when the grant has one. That address is not written in plaintext in KV. It stays inside the encrypted props and is copied onto the token response when Maru's tokens are issued.

## Catalog

The catalog lists three plugins, `gmail`, `google-calendar`, and `google-drive`. Each `maru.json` sets `auth` to `oauth` and `fields` to `[]` for its one connector (`gmail`, `calendar`, or `drive`). Each `mcp.json` lists only that product's gateway URL: `https://google.maru.chaeyn.com/mcp/gmail`, `/mcp/calendar`, or `/mcp/drive`.

Tool definitions stay in `catalog/google/server/tools.mjs`. The bridge at `catalog/google/server/google.mjs` stays for a custom connector that supplies the user's own client. Maru does not ship that bridge inside the three plugins. Delete tools stay `irreversible`. `gmail_send_message` stays `send`.

An install of the old `google` catalog plugin is split on daemon start, before the in-place catalog update in spec [0028](0028-connectors.md). Connector ids stay `gmail`, `calendar`, and `drive`, so connections, tool rules, guidelines, and the enabled flag stay, and the rows point at the gateway with `auth: oauth`. A connection that was not OAuth becomes `needs_auth` unless it is disabled. Its key fields and sign-in columns are cleared. An unlocked secret store deletes that secret. A locked store updates the rows and removes the secret on a later unlocked start. An OAuth connection stays signed in. A plugin folder the user installed under the name `google` is left alone. A connector the user already removed is not put back. Later version changes of the three plugins use the in-place update.

## Owner setup

The repository ships none of these values.

1. In the Google Cloud console, create or select a project.
2. Enable the Gmail API, the Google Calendar API, and the Google Drive API.
3. On the OAuth consent screen, choose External. While the app is in testing, add test users (at most 100). Gmail and Drive need that list until the restricted-scope assessment. Calendar can be used more widely after verification.
4. Create one OAuth client of type Web application. Register the redirect `https://google.maru.chaeyn.com/callback`.
5. Create a Cloudflare account, a Worker, and a KV namespace. Bind the namespace as `OAUTH_KV`. Put the real namespace id in the local Wrangler config, not in git. The committed id is the placeholder `replace-with-kv-namespace`.
6. Set the Worker secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `COOKIE_KEY` (at least 32 characters). Set `ISSUER` to `https://google.maru.chaeyn.com`. Attach the custom domain `google.maru.chaeyn.com`.
7. Deploy `workers/google-mcp` with Wrangler. Names for a local `.dev.vars` file are listed in `.dev.vars.example` with empty values.
8. After the deploy, open `https://google.maru.chaeyn.com/oauth/client-metadata.json` and check that it answers. Notion and other servers that prefer the document read it from there.

## Privacy

`/privacy` says that MCP traffic passes through the gateway and that the only stored credentials are encrypted grants. There is no separate copy of a Google token.

## Test plan

Tests use fakes. They do not call Google or Cloudflare. They cover loopback rejection, rate limits, scope lists, encryption (a KV dump does not contain the Google tokens, and the token Maru holds can decrypt them), and a sign-in through Maru's connector client against the local gateway. A clock jump past the Google access-token lifetime refreshes it without a new sign-in. `invalid_grant` removes that grant.

A live Google sign-in is opt-in after the owner completes the setup above. It is not part of this change.

## Non-goals

The `gog` CLI and `permissions/command.ts` are unchanged. This spec does not create the Google Cloud project or the Cloudflare account.
