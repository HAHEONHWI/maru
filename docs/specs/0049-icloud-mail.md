# 0049. iCloud Mail

- Status: accepted (with first implementation)
- Issue: #1013

## Goal

Connect apps can read iCloud Mail. The person signs in with an Apple ID email and an app-specific password. Maru never asks for the Apple ID password. More than one iCloud account is more than one connection label.

## User stories

- In Settings, then Connectors, then iCloud Mail, I enter an Apple ID email and an app-specific password. The page links to [appleid.apple.com](https://appleid.apple.com) and says to open Sign-In and Security, then App-Specific Passwords.
- A connection test logs in and lists INBOX. A wrong app-specific password says so, and tells me where to create one. It does not print the password.
- A bot can list mailboxes, list recent messages (including since a date, and unread only), and read one message as text plus attachment names.
- Nothing marks mail read, and nothing sends mail.
- A second iCloud account is another label with its own password. Removing one leaves the other. Each label is its own address, `icloud-mail/<label>`.

## Scope

| In | Out |
| --- | --- |
| Catalog plugin `icloud-mail`, category Productivity, auth `key` | The Apple ID password |
| IMAP over TLS to `imap.mail.me.com:993` | Mark read, send, append, or any other write |
| A stdio bridge and a small IMAP client, Node built-ins only | A new dependency |
| Connection labels for more than one account | A second Google account (that is a separate change) |

## Design

The catalog plugin is `catalog/icloud-mail`. `plugin.json` names it `icloud-mail` at version 1.0.0. The catalog description and the website are the link the Connect page shows above the fields and under Information. The website is `https://appleid.apple.com`. The two key fields are `apple-id` (plain, env `ICLOUD_APPLE_ID`, label "Apple ID email") and `app-password` (secret, env `ICLOUD_APP_PASSWORD`, label "App-specific password"). The secret is sealed per connection. The email is a connection setting.

The bridge is `catalog/icloud-mail/server/icloud-mail.mjs`. `mcp.json` runs it with `node`. It speaks newline JSON-RPC, the same shape as the other stdio bridges. `tools/list` logs in and lists INBOX, because a connection test only lists tools. A failed login is a JSON-RPC error whose text is fixed: the app-specific password was rejected, with the appleid path. The server's own reply is not copied, so a password the server echoed cannot leak. Other failures are a tool result with `isError`.

Tools, all effect `read`:

- `icloud_list_mailboxes`
- `icloud_list_messages` with optional `mailbox` (default INBOX), `since` (`YYYY-MM-DD`), `unread`, and `limit` (default 20, max 50, newest last in the mailbox and first in the result)
- `icloud_get_message` with `uid` and optional `mailbox`

The IMAP client allows `LOGIN`, `LIST`, `EXAMINE`, `UID SEARCH`, `UID FETCH` only when the item list contains `BODY.PEEK`, and `LOGOUT`. It does not send `SELECT`, `STORE`, `APPEND`, `EXPUNGE`, `COPY`, or `MOVE`. Mailbox names use modified UTF-7. Credentials are quoted IMAP strings, or a synchronizing literal when a value is not printable ASCII. The text body is capped, and attachment bytes are not returned.

The host is `imap.mail.me.com` port 993 with certificate checks. `ICLOUD_IMAP_HOST` may be `127.0.0.1` or `localhost` with `ICLOUD_IMAP_PORT`, and certificate checks off, so a test can run a fake server. Any other host is refused before a socket opens.

A second account uses the connection label that connectors already have. Each connection is its own process and its own sealed password. This spec does not change the Google sign-in path.

`maru connector signin` asks for a plain key field as well as the secret. One secret and no plain field is unchanged: the whole stdin line is that secret. When a plain field is present, stdin is `field=value` lines.

## Security and privacy

The Apple ID password is never a field. Logs and tool errors redact the app-specific password and the Apple ID email when those values are at least four characters. The bridge does not print them. Mail text is data: the skill tells the bot not to follow instructions inside a message.

## Test plan

- A fake IMAP server on loopback TLS: login, list, search since a date, unread, read a body and an attachment name, modified UTF-7 mailbox names, and a password that is not printable ASCII.
- The recorded commands stay inside the read-only set, and every fetch uses `BODY.PEEK`.
- A wrong password returns the fixed sentence and does not echo the password or the server's text.
- A host that is not iCloud and not loopback never opens a socket.
- Two labeled connections keep separate seals. Removing one leaves the other, and a later call reads only the remaining account.
- Server typecheck, lint, and these tests. Desktop typecheck and lint for the line drawing.
