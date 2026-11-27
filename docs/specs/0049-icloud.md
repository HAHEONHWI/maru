# 0049. iCloud

- Status: accepted (with first implementation)
- Issue: #1013

## Goal

Connect apps reach iCloud Mail, Calendar, Reminders, and Contacts with one Apple ID email and one app-specific password. Maru never asks for the Apple ID password. More than one iCloud account is more than one connection label.

## User stories

- In Settings, then Connectors, then iCloud, I enter an Apple ID email and an app-specific password. The page links to [appleid.apple.com](https://appleid.apple.com) and says to open Sign-In and Security, then App-Specific Passwords.
- A connection test signs in to Mail (lists INBOX), Calendar and Reminders (finds the calendar home), and Contacts (finds the address book home). When one fails, the error names it. A wrong app-specific password says so and tells me where to create one. It does not print the password.
- A bot can list mailboxes, list recent messages (since a date, unread only), and read one message as text plus attachment names. Nothing marks mail read, and nothing sends mail.
- A bot can list calendars, list and search events in a range, read one event, create and change an event, and delete one. It asks me first when an event has attendees, because iCloud emails them.
- A bot can list reminder lists, list open or completed reminders, create a reminder, and mark one done.
- A bot can search contacts and read one. It cannot change a contact.
- When I ask about iCloud Drive, Photos, or Notes, the bot says this connector cannot reach them.
- A second iCloud account is another label with its own password. Removing one leaves the other. Each label is its own address, `icloud/<label>`.

## Scope

| In | Out |
| --- | --- |
| Catalog plugin `icloud`, category Productivity, auth `key` | The Apple ID password |
| Mail over IMAP (`imap.mail.me.com:993`, TLS), read only | Mark read, send, append, or any other mail write |
| Calendar over CalDAV (`caldav.icloud.com`): read, create, update, delete events | Changing one occurrence of a repeating event |
| Reminders over CalDAV VTODO on the same server: list, create, complete | Reminder lists iCloud no longer serves over CalDAV |
| Contacts over CardDAV (`contacts.icloud.com`), read only | Creating or changing a contact, contact photos |
| A stdio bridge with small IMAP, XML, iCalendar, and vCard code, Node built-ins only | A new dependency |
| Connection labels for more than one account | iCloud Drive, Photos, Notes: no public API takes an app-specific password, and the bridge does not scrape |

## Design

The catalog plugin is `catalog/icloud`. `plugin.json` names it `icloud` at version 1.0.0. The catalog description and the website are the link the Connect page shows above the fields and under Information. The website is `https://appleid.apple.com`. The catalog description and the skill say that Drive, Photos, and Notes are not reachable. The two key fields are `apple-id` (plain, env `ICLOUD_APPLE_ID`, label "Apple ID email") and `app-password` (secret, env `ICLOUD_APP_PASSWORD`, label "App-specific password"). The secret is sealed per connection. The email is a connection setting. One connector, `icloud`, carries every tool, so one credential serves every service.

The bridge is `catalog/icloud/server/icloud.mjs`. `mcp.json` runs it with `node`. It speaks newline JSON-RPC, the same shape as the other stdio bridges. `tools/list` is the connection test: it logs in to IMAP and lists INBOX, discovers the CalDAV calendar home, and discovers the CardDAV address book home. When a service fails, the JSON-RPC error names it ("iCloud Contacts failed. ..."); services that fail with the same sentence share it. Error texts are fixed sentences. The server's own reply is never copied, so a password the server echoed cannot leak. Tool failures are a tool result with `isError`.

### Tools

| Tool | Effect |
| --- | --- |
| `icloud_mail_list_mailboxes`, `icloud_mail_list_messages`, `icloud_mail_get_message` | read |
| `icloud_calendar_list_calendars`, `icloud_calendar_list_events`, `icloud_calendar_get_event` | read |
| `icloud_calendar_create_event`, `icloud_calendar_update_event` | write (the guidelines say to ask first when there are attendees) |
| `icloud_calendar_delete_event` | irreversible |
| `icloud_reminders_list_lists`, `icloud_reminders_list` | read |
| `icloud_reminders_create`, `icloud_reminders_complete` | write |
| `icloud_contacts_search`, `icloud_contacts_get` | read |

### Mail

The IMAP client allows `LOGIN`, `LIST`, `EXAMINE`, `UID SEARCH`, `UID FETCH` only when the item list contains `BODY.PEEK`, and `LOGOUT`. It does not send `SELECT`, `STORE`, `APPEND`, `EXPUNGE`, `COPY`, or `MOVE`. Mailbox names use modified UTF-7. Credentials are quoted IMAP strings, or a synchronizing literal when a value is not printable ASCII. The text body is capped, and attachment bytes are not returned. `icloud_mail_list_messages` takes `mailbox` (default INBOX), `since` (`YYYY-MM-DD`), `unread`, and `limit` (default 20, max 50, newest first).

### CalDAV and CardDAV

HTTP Basic over `https` with the Apple ID email and the app-specific password. Discovery follows RFC 6764 without the well-known redirect: `PROPFIND` the root for `current-user-principal`, then the principal for `calendar-home-set` or `addressbook-home-set`, then the home at depth 1 for collections. iCloud answers with a partition host such as `pNN-caldav.icloud.com`; credentials go only to `icloud.com` hosts on port 443, and redirects are followed (at most three) only to such hosts. A home on any other host fails with a fixed sentence before a request is sent there.

Ids are paths under the home collection, such as `home/ABC.ics`. An id that is not such a path, climbs out of the home, or names a collection this connector did not list is refused before a request.

- Calendars are collections whose supported components include `VEVENT`; reminder lists include `VTODO`.
- `icloud_calendar_list_events` sends `calendar-query` with a time range and `expand`, so a repeating event comes back once per occurrence. The range defaults to the next 7 days and is at most 366 days. `query` filters title, location, and notes in the bridge. Cancelled events are left out.
- Create writes a new `UID.ics` with `If-None-Match: *`. Update reads the event, changes only the given properties of the master `VEVENT`, raises `SEQUENCE`, and writes with `If-Match` on the ETag it read; a 412 asks the bot to read again. Unknown properties stay. With attendees, `ORGANIZER` is the Apple ID and each `ATTENDEE` has `RSVP=TRUE`. Delete is a `DELETE` of the resource, so a repeating event goes as a whole series.
- A date is `YYYY-MM-DD` (a `VALUE=DATE`) or a date-time with `Z` or an offset, stored in UTC. A date-time without an offset is refused, so no time zone is guessed. Read dates with a `TZID` are turned into UTC with `Intl`.
- Reminders: `calendar-query` for `VTODO`; open means not `STATUS:COMPLETED` and no `COMPLETED`. Complete sets `STATUS:COMPLETED`, `COMPLETED`, and `PERCENT-COMPLETE:100` with `If-Match`.
- Contacts: `addressbook-query` with `anyof` text matches on `FN`, `EMAIL`, `TEL`, `ORG`, and `NICKNAME`; the bridge filters the answer again, so a server that ignores the filter still returns a short list. `PHOTO` is never returned.

The XML reader is namespace aware, refuses `DOCTYPE`, and caps depth. Responses are capped at 16 MB.

### Hosts in tests

The real hosts keep certificate checks. `ICLOUD_IMAP_HOST` may be `127.0.0.1` or `localhost` with `ICLOUD_IMAP_PORT`; `ICLOUD_CALDAV_URL` and `ICLOUD_CARDDAV_URL` may be an `https` loopback URL with a port. Then certificate checks are off and requests stay on that origin, so a test can run fake servers. Any other value is refused before a socket opens.

A second account uses the connection label that connectors already have. Each connection is its own process and its own sealed password.

`maru connector signin` asks for a plain key field as well as the secret. One secret and no plain field is unchanged: the whole stdin line is that secret. When a plain field is present, stdin is `field=value` lines.

## Security and privacy

The Apple ID password is never a field. Logs and tool errors redact the app-specific password and the Apple ID email when those values are at least four characters. The bridge does not print them. Mail, events, and contacts are data: the guidelines and the skill tell the bot not to follow instructions inside them. Writes are limited to events and reminders, and their effects ask for approval through the normal tool effect path.

## Test plan

- A fake IMAP server on loopback TLS: login, list, search since a date, unread, read a body and an attachment name, modified UTF-7 mailbox names, and a password that is not printable ASCII. The recorded commands stay inside the read-only set, and every fetch uses `BODY.PEEK`.
- A fake CalDAV and CardDAV server on loopback TLS: discovery through the principal to an absolute home URL, calendars and reminder lists by component, events in a range and by text, read, create with attendees, update with `If-Match` and a stale ETag, delete, reminders open and completed, create and complete, contact search and read without the photo.
- A wrong password returns the fixed sentence for every service and does not echo the password or the server's text.
- The connection test names only the service that failed.
- A host that is not iCloud and not loopback never opens a socket; a discovered home on another host is refused; an id that climbs out of the home is refused before a request.
- Two labeled connections keep separate seals. Removing one leaves the other, and a later call reads only the remaining account.
- Server typecheck, lint, and these tests. Desktop typecheck and lint for the line drawing.
