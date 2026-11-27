# 0046. Google Workspace MCP

- Status: accepted
- Date: 2026-11-27 (first version 2026-11-25, as the Google MCP gateway)
- Issues: #847, #1012, #1058

## Goal

Gmail, Google Calendar, and Google Drive connect from the catalog straight to Google's own remote Workspace MCP servers. Maru does not call Google's REST APIs for an agent, keeps data it gets from Workspace for at most 30 days, and deletes it when the person disconnects. Several Google accounts per connector keep working (#1012). Maru's gateway (`workers/google-mcp`) is retired.

## Why

Google's pages, read 2026-11-27:

- [Announcement](https://workspaceupdates.googleblog.com/2026/11/mcp-servers-cli-standardized-usage-tiers-now-available.html): Workspace MCP servers and the Workspace CLI are generally available. From 2027-02-01 an AI agent must use them instead of calling the REST APIs.
- [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools), effective 2027-02-01. §1: an AI agent or harness uses Google MCP, and must not work around it or present itself as a non-agent. §2: no long-term storage of data fetched from Workspace; technical information derived from it (embeddings, indexes, caches) is kept at most 30 days.
- [Quotas and pricing](https://developers.google.com/workspace/guides/quota-pricing): from 2027-02-01 an AI agent that calls REST directly gets the Standard tier quota whatever its tier.
- [Configure the MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers): the endpoints, scopes, personal mode, and the "Use this client for an AI-powered agent" setting (`is_agentic`).
- [Workspace CLI](https://developers.google.com/workspace/guides/workspace-cli): `gwscli`, for agents in a terminal.

The first version of this spec assumed Google had no remote MCP server for a personal account. That is no longer true, and the gateway calls REST for an agent, which the addendum forbids from 2027-02-01.

## Endpoints

Maru uses the `/mcp/v1self` path of each server. On `/mcp/v1`, Google asks the person to confirm a sensitive action through MCP form elicitation, which Maru's MCP client does not support. `/mcp/v1self` serves the same tools without those sensitive ones, and Maru's own approvals apply to every write.

| Connector | URL | Scopes Maru asks for (under `https://www.googleapis.com/auth/`), plus `openid` and `email` |
| --- | --- | --- |
| `gmail` | `https://gmailmcp.googleapis.com/mcp/v1self` | `gmail.readonly`, `gmail.compose`, `gmail.modify` |
| `calendar` | `https://calendarmcp.googleapis.com/mcp/v1self` | `calendar.calendarlist.readonly`, `calendar.events.freebusy`, `calendar.events.readonly`, `calendar.events` |
| `drive` | `https://drivemcp.googleapis.com/mcp/v1self` | `drive.readonly`, `drive.file` |

The sign-in module (`packages/sign-in/src/google.ts`) also knows Docs, Sheets, Slides, Chat, Tasks, and People (`docsmcp`, `sheetsmcp`, `slidesmcp`, `chatmcp`, `tasksmcp`, and `people.googleapis.com`) with the scopes Google lists, so a catalog plugin for them needs only its `maru.json`, `mcp.json`, and skill. They are not in the catalog yet.

## Sign-in

What Google publishes (read 2026-11-27 from the well-known documents):

- Each server's protected resource metadata names `https://accounts.google.com/` as its authorization server. The authorization server metadata has the issuer `https://accounts.google.com`, `S256`, the `iss` callback parameter, and `client_secret_post` and `client_secret_basic` token authentication.
- It has no `registration_endpoint` and no `client_id_metadata_document_supported`. So there is no one-click sign-in: Maru's client metadata document and dynamic registration are both unavailable, and the sign-in returns `needs_client` (spec [0028](0028-connectors.md) §4.1, step 4).

So each Google account signs in with the person's own OAuth client, typed into Settings:

- **Personal mode, Desktop app, agentic.** The guide links to `https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true`. Personal mode needs no app review and no consent screen setup. A Desktop client accepts Maru's loopback redirect on any port. Without "Use this client for an AI-powered agent", Google answers every call with `invalid token`. A personal-mode client serves only the Google account that created it, so a second account creates its own client.
- **The authorization request** adds `access_type=offline` and `prompt=select_account consent`, so Google issues a refresh token and lets the person pick another account. The scope is the connector's list above, plus Google scopes an earlier grant of the same connection named. Short gateway scope names such as `gmail` are dropped.
- **The account** comes from the `email` claim of the ID token in Google's token response. The token arrives straight from Google's token endpoint over TLS, so its signature is not checked (OpenID Connect Core §3.1.3.7). An unverified email is ignored.
- **The client secret** is required in the form and sealed with the connection, as for any typed client. Maru never ships a Google client id or secret.
- Discovery, PKCE, `state`, `iss`, the `resource` parameter, and refresh follow spec [0028](0028-connectors.md) §4.1 unchanged. The server's issuer check already treats `https://accounts.google.com/` and `https://accounts.google.com` as the same address. Google does not rotate the refresh token, so the old one is kept. `invalid_grant` makes the connection `needs_auth`.

## Several accounts

Add account signs in again with the same form. `prompt=select_account` lets the person pick the other account. A blank label becomes the part of the email before `@` (spec [0028](0028-connectors.md) §4.4). A bot calls `gmail/school`, `calendar/school`, or `drive/school`.

## Tools and effects

The catalog lists Google's tool names as the servers publish them. The three plugins are version `2.0.0`.

| Connector | Read | Write | Send | Irreversible | Hidden |
| --- | --- | --- | --- | --- | --- |
| `gmail` | `search_threads`, `get_thread`, `get_message`, `list_drafts`, `get_draft`, `list_labels`, `list_filters` | `create_draft`, `update_draft`, label, spam, and untrash tools, `create_label`, `update_label` | none | `trash_thread`, `trash_message` | `create_filter` (needs `gmail.settings.basic`, which Maru does not ask for) |
| `calendar` | `list_calendars`, `list_events`, `search_events`, `get_event`, `suggest_time` | `create_event`, `update_event` | `respond_to_event` (draft card: to `eventId`, body `responseStatus`) | none | none |
| `drive` | `search_files`, `list_recent_files`, `get_file_metadata`, `get_file_permissions`, `get_shared_drive_metadata`, `list_file_revisions`, `read_file_content`, `download_file_content` | `create_file`, `copy_file`, `update_file` | none | `trash_file` | none |

Sending mail, replying, forwarding, deleting an event, requesting access, and sharing are only on `/mcp/v1`. Mail therefore stops as a Gmail draft the person sends in Gmail. When Maru's MCP client supports form elicitation, a later change can move to `/mcp/v1` and map those tools to draft cards.

## Moving from the gateway

- The three catalog plugins move to `2.0.0`, so the in-place catalog update of spec [0028](0028-connectors.md) §3 points each connector at Google's URL on the next daemon start. Connection ids, labels, notes, defaults, tool rules a person changed, and the enabled flag stay.
- A sealed OAuth credential whose `resource` is on another origin than the connector's new URL no longer fits. An unlocked secret store deletes it and the connection becomes `needs_auth` (a disabled one stays disabled). A locked store updates the rows and removes the seal on a later unlocked start. The person signs in again with their own client. This rule is general: any catalog connector that moves to another host signs out.
- The old `google` plugin split (spec [0028](0028-connectors.md) §3) now lands on Google's URLs too.
- The gateway keeps answering Maru releases from before this change until 2027-02-01. From then its Google routes (`/register`, `/authorize`, `/token`, `/callback`, `/mcp/*`, and both well-known documents) answer `410`, and `/token` answers `invalid_grant`, so an old release shows `needs_auth` instead of retrying. The owner then removes the Google code from the Worker. `/oauth/client-metadata.json`, `/privacy`, and `/` stay, because Notion and other servers read Maru's client metadata document there.
- The `stdio` bridge `catalog/google/server/google.mjs`, which called the REST APIs with the person's own client, is removed. `catalog/google/server/tools.mjs` stays only for the gateway until its Google code is removed.

## Local agent paths

Agents in a terminal use Google's Workspace CLI `gwscli` instead of a REST client:

- `maru-brief` runs only `gwscli gmail search_threads` and `gwscli calendar list_events`, refuses any other command, and turns telemetry off. `gwscli` signs in one Google account, so the brief reads one account. `MARU_GWSCLI_BIN` points to another binary.
- `maru-mail-send` checks that `gwscli auth status` names the draft's account, then runs `gwscli gmail send_message` with the approved draft. It answers the CLI's own confirmation with `ALLOW_ONCE` for that one call, because the person approved that exact draft in Maru. Attachments travel as base64 and are capped at 1 MB in all; a larger file goes as a Drive link in the body.
- The command classifier treats `gwscli gmail send_message`, `reply`, `forward`, and `gwscli calendar respond_to_event` as `send`, and the desktop's Approvals marks them destructive. `gog` keeps its rules for setups that still have it.

The owner installs `gwscli`, creates a personal-mode Desktop client with the agent setting, runs `gwscli auth setup`, then `gwscli auth login gmail calendar --bundle=readonly` for the brief, and `gwscli auth login gmail send_message` for sending, in a terminal with a browser.

## Data from Workspace

What Maru keeps from a Google connector, and for how long (Addendum §2):

| What | Where | How long |
| --- | --- | --- |
| A tool result (mail, events, file text) | The chat step that called the tool (`messages.data`: `result` and `output`) | At most 30 days. The daily job at 04:00 replaces a result older than 29 days with "Removed. Maru keeps data from Google Workspace for at most 30 days." Signing out or removing that account does the same at once for every result of that address (`gmail/school`). Removing the connector or its plugin does it for every account |
| The search index | `messages_fts` indexes a step's text, which is the one-line address header, not the result | The header is rewritten with the result |
| Tool definitions | `connections.tools` | While connected. Google's tool descriptions, not the person's data. Removed with the connection |
| The account's email | `connections.account` | While connected, to tell accounts apart. Removed with the connection |
| OAuth tokens and the client secret | The sealed secret store | Until sign-out, removal, `invalid_grant`, or a move to another host |
| A draft card's preview | `approvals.preview` | Written by the bot for the person, not fetched from Workspace |
| The brief's seen list | `~/.local/state/maru/brief-seen.txt` | Item ids only (`gmail:<account>:<thread id>`), kept so an alert does not repeat |

Not covered yet, and tracked as follow-ups: a bot reply that quotes Workspace content, a compaction summary, a memory note a bot writes from it, an engine CLI's own transcript folder (Claude Code, Codex), and pruning the brief's seen list after 30 days.

## Maru Cloud (design notes, not built)

Google's tiers (from the announcement and the quotas page, and #1058):

- **Standard**: free, 5,000 MCP requests per project, per product, per day. Some tools count as several requests.
- **Scaled**: from 2027-04-01, Gmail, Calendar, and Drive MCP calls are billed from the first request: $0.10, $0.20, $0.25, and $0.50 per 1,000 requests for Light, Medium, Plus, and Premium tools.

Two ways Maru Cloud could sign people in:

| | One shared Maru project | One project per customer |
| --- | --- | --- |
| Sign-in | One click with Maru's client | The guided client setup of this spec |
| Google review | App verification, plus the restricted-scope security assessment for Gmail and Drive | None in personal mode |
| Quota | 5,000 a day per product for every customer together, so Scaled is needed almost at once | 5,000 a day per product for each customer, free |
| Cost | Billed per call from the first request; Maru pays or passes it on | Free on Standard |
| Secrets | One client secret in Maru Cloud | Each customer's client secret, sealed per tenant |

This change builds the per-customer path. A shared project is worth it only once there are paying customers to cover the Scaled bill and the assessment.

## Owner steps

The repository ships no Google client id, client secret, or account id.

1. Create a personal-mode client: open the Google Cloud console as the Google account to connect, go to `https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true`, keep Desktop app and "Use this client for an AI-powered agent", create it, and copy the client ID and secret.
2. In Maru, Settings, Connectors, Gmail, Add account: paste both, sign in, and check that the account's email shows and the tool list loads (25 tools on Gmail, 8 on Calendar, 12 on Drive on 2026-11-27). Repeat for Calendar and Drive with the same client.
3. Live checks that the fakes cannot prove: Google accepts the loopback path `/oauth/callback` on a Desktop client, accepts the `resource` parameter, and refreshes after an hour; a read call and `create_draft` work; a second Google account with its own client lands on its own label; signing out removes that account's tool results from the chat.
4. Install `gwscli`, run the setup of [Local agent paths](#local-agent-paths), and run `node plugins/maru-brief/skills/maru-brief/scripts/collect.mjs brief` and a `maru-mail-send --preview`. Check that the flags Maru passes (`--startTime`, `--query`, JSON lists for `--to`) are the ones `gwscli <service> <action> --help` lists.
5. Leave the gateway deployed until 2027-02-01. After that date, deploy the Worker once so the retired routes answer `410`, then remove its Google code in a pull request.

## Test plan

Tests use fakes and never call Google:

- Sign-in (`packages/sign-in/src/mcp.test.ts`): a fake Google with Google's metadata shapes (an authorization server listed with a trailing slash, no registration) returns `needs_client` without a client; with a typed client the authorize URL has `access_type=offline`, `prompt=select_account consent`, S256, the resource, and the connector's scopes; the account comes from the ID token; a refresh keeps Google's refresh token.
- Catalog and update (`apps/server/src/plugins/*.test.ts`): the shipped Google plugins point at `/mcp/v1self`; a seal for another host is dropped, also after a locked start; the `google` split lands on Google's URLs.
- Data (`apps/server/src/connectors/workspace-data.test.ts`, `apps/server/src/daily/daily.test.ts`): results older than the window are removed and newer or other services' results stay; sign-out removes one account's results; removing the connector removes all.
- Gateway (`workers/google-mcp`): the Google routes answer before 2027-02-01 and are retired from that date; the client metadata document stays.
- Desktop: Settings and Connect apps show the Google client guide, require both fields, and pass them to the sign-in; `npm run ui:audit` covers `connectors-google` and `connect-apps-detail`.
- Skills: `maru-brief` runs only read commands with local day bounds; `maru-mail-send` sends JSON lists and refuses another account.
- A live sign-in against Google is the owner step above.

## Non-goals

This change does not create a Google Cloud project, register a shared client, deploy or remove the gateway, add Docs, Sheets, Slides, Chat, Tasks, or People to the catalog, or add MCP form elicitation to Maru's client.
