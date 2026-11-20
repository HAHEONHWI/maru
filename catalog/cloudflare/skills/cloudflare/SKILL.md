---
description: Work with Cloudflare zones, DNS records, and Workers.
---

# Cloudflare

The connector talks to Cloudflare's API MCP server. It reaches the whole Cloudflare API through one tool, so the effect of a call is not known from its name: treat every call as irreversible.

## Settings: an API token

The user does this once, before the first connection. Settings shows the same list beside the connector.

1. Open the Cloudflare dashboard, then My Profile, then API Tokens, and create a token.
2. Pick the permissions the work needs, and nothing wider: Zone read for reading, Zone DNS edit for records, Cache Purge for a purge, and Workers Scripts edit only when the bot should deploy. Limit the token to the zones it should reach.
3. Copy the token; Cloudflare shows it once.
4. In Maru, open Settings, then Connectors, then Cloudflare, then Add account. Paste the header value as the word `Bearer`, one space, then the token, because Maru sends the value into the `Authorization` header exactly as typed.
5. Test the connection. A token without the zones it needs fails the test with the zone named in the error.

From a terminal: `maru connector add cloudflare --label <label>`, which asks for the header value without echoing it.

## Reading

1. `whoami` says which token is in use and what it may do. Run it first when a call is refused, so the answer names the permission instead of guessing.
2. `search` finds the API operation for a job by description, without touching the network.
3. `docs` searches Cloudflare's documentation.
4. `execute` runs a request against the API. Reading with it is still an irreversible call as far as the permission rules go, so prefer `search` when the user only wants to know what exists.

## Changing

- Read the zone and the record first, then change only what the user named.
- A DNS change, a cache purge, and a deletion cannot be undone from here. Show the record, the type, and the value in the answer before the call, and again after it.
- Never purge a whole zone when the user named a URL or a tag.

## Reporting

- Name the zone and the record in the answer. A record id alone is not an answer.
- When a call fails, quote the API's error and say which permission it names. Do not retry with a wider token.
- Never write the token, or a value read from the API that looks like one, into a message or a log.
