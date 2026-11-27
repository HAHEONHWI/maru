# 0049. iCloud

- Status: accepted (with first implementation)
- Issue: #1013, #1023 (This Mac)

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

## This Mac

Apple has no OAuth for iCloud data. A Mac that is signed in to iCloud and runs Maru can read iCloud through macOS itself, with no password: the person allows access once in the macOS prompts.

### User stories

- On a Mac whose app talks to a server that can reach this Mac (a joined device, or the primary on this same Mac), Connect apps, then iCloud, starts with a choice: This Mac first and chosen, then App-specific password with "Works when the Mac is off.". This Mac has one button, Allow on this Mac. It shows the macOS prompts for Calendar, Reminders, Contacts, and Mail (Automation of Mail). It asks for nothing else.
- After that, the page and the connection's detail say per service what macOS allows, such as "On Test Mac: Calendar allowed, Reminders allowed, Contacts denied, Mail allowed.", and, for each refused service, the System Settings → Privacy & Security pane that changes it.
- A bot on the home server uses the same tools while the Mac is online. When the Mac is offline, a call fails with a sentence that names the Mac and suggests the app-specific password connection.
- On a computer that is not a Mac, or a Mac the server cannot reach, the page shows the app-specific password fields only.

### Design

The `icloud` catalog plugin has a second connector, `icloud-mac` ("iCloud on a Mac"), auth `key` with one plain field, `mac` (env `ICLOUD_MAC_DEVICE`, label "Mac"): the device id of the Mac. No secret is sealed. Its tool rules are the rules of `icloud`, with the same names and effects, so a skill or routine works with either connector. Its address is `icloud-mac/<label>`; the app labels it after the Mac's name, so a second Mac is a second label. `mcp.json` names a stub bridge, `server/mac.mjs`, that only answers that the server must route the connection; it never reaches a network.

The server does not run that bridge. `withMacICloud` wraps the MCP client: a connection of the catalog `icloud-mac` connector (the plugin source must be `catalog`) goes to the Mac, every other connection to the MCP client.

- The Mac is a joined device, reached with two device requests over the join link, like `desktop.call` (spec 0046): `icloud.access { prompt }` answers `{ calendar, reminders, contacts, mail }`, each `granted`, `denied`, `restricted`, `not_determined`, `no_account`, or `unknown`; `icloud.call { tool, arguments }` answers `{ ok, text }`. The access ask waits five minutes for the person at the prompts; a call waits two minutes.
- When the device is the primary and the primary runs on macOS, the same code runs on the primary itself.
- The connection test is `icloud.access` with `prompt: true`. It lists the tools when macOS allows at least one service. The per-service line is the connection detail. When no service is allowed, the state is `needs_permission` with the same line.
- While the test waits at a macOS prompt, the Mac sends a part `{ waiting }` naming the service, and the connection detail reads "Waiting for the Calendar prompt on Test Mac. Answer it on that Mac." (Mail: "the prompt to let Maru control Mail"), so Connect apps shows it under the button. Each part restarts the five-minute wait. `PROTOCOL_VERSION` stays 1; a primary from before the part drops the ask, so the primary is updated before the Mac.
- The test holds no lock. The server answers each request of a session as it comes, not in a queue behind the one before, so the app sends messages and makes other calls while a connector test or a device request is slow.
- A failed call is a tool result with `isError`, so the connection stays connected and works again when the Mac is back. An offline Mac, a Mac no longer joined, and a primary that is not a Mac each have a fixed sentence. A device id never appears in it.

On the Mac, a call is checked by the same rules as the app-specific password bridge (unknown fields, a date-time without an offset, a range over 366 days, limits) before anything runs, then becomes a helper request. The helper is JavaScript for Automation run with `/usr/bin/osascript -l JavaScript`. The request is a JSON literal in front of the script on stdin, so no value is a process argument. It prints one JSON line.

- Access is two helper ops. `access` reads every status without asking. `ask { service, seconds }` shows one prompt and returns `{ state }`. With `prompt: true` the Mac asks Calendar, Reminders, and Contacts in that order, each only while its status is not determined, then checks Mail, so the prompts come one after another. Under osascript the EventKit completion block never runs, so after asking the helper reads `authorizationStatusForEntityType` every 200 ms and returns as soon as it is no longer not determined, or after 120 seconds. Contacts is read the same way and also stops when its completion runs. The Mac daemon logs each helper op (`icloud-helper`, op and milliseconds) and each prompt (`icloud-prompt`, service, state, and milliseconds), never a tool's arguments.
- Calendar and Reminders use EventKit (`requestFullAccessToEvents`/`Reminders` on macOS 14 and newer, `requestAccessToEntityType` before), limited to calendars whose source is iCloud. Ids are EventKit identifiers. A repeating event is changed or deleted as a whole series (`EKSpanFutureEvents` from the first occurrence). A whole-day date is a day in the Mac's own time zone.
- EventKit cannot invite attendees, so `attendees` is refused with a sentence that points to the app-specific password connection.
- Contacts uses the Contacts framework, in the CardDAV container named iCloud (or every CardDAV container when none has that name). It reads names, nickname, organization, job title, emails, phones, postal addresses, and birthday. It does not read notes, which need an entitlement, or photos. It never writes.
- Mail uses Mail's scripting dictionary on the account whose type is iCloud: mailbox names, message headers, and one message's text (capped at 20,000 characters) and attachment names. It does not change read status, move, delete, or send. Reaching Mail opens Mail.app when it is closed. Error -1743 is a refused Automation answer.
- A refused service is `{ denied, state }` and becomes "Contacts is not allowed for Maru on this Mac. To change it, open System Settings → Privacy & Security → Contacts, and turn on Maru." Mail points to Automation instead.

The app finds "this Mac" in the main process: on darwin only, the joined device id from the join record under `MARU_HOME` (or `~/.maru`) when the server lists it as a joined device that is not revoked, otherwise the primary when the app reaches its server on a loopback address. `server-connectors:this-mac` returns `{ device, name }` or null.

No entitlement is added. The app's Info.plist gets usage descriptions for `NSCalendarsUsageDescription`, `NSCalendarsFullAccessUsageDescription`, `NSRemindersUsageDescription`, `NSRemindersFullAccessUsageDescription`, `NSContactsUsageDescription`, and `NSAppleEventsUsageDescription`. macOS shows the prompt on behalf of the responsible app, which is the app that started the Maru Server process on that Mac.

### Not checked on Linux

The helper runs only on macOS. Tests fake osascript. These need a real Mac: that the prompts appear and are attributed to Maru, that the status read after a prompt changes as soon as the person answers it, that the Reminders fetch completion runs, the iCloud source and container names, Mail's account type and the `whose` filters, and how long Mail takes on a large mailbox.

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
- This Mac: a call is planned by the bridge's rules before osascript starts, and its values are on stdin, not in argv. A refused service names the service and its System Settings pane. A device that is not a Mac is refused. The catalog `icloud-mac` connector has the tools and effects of `icloud`. A primary that is a Mac tests and calls locally; no allowed service is `needs_permission`. The real helper source runs in a fake JXA bridge: a status that turns granted while no completion runs returns in well under a second, a refusal is reported, an unanswered prompt stops at its limit, and the waiting line is the detail during the test. Over a real join link (a Linux primary and a joined daemon with platform darwin and a fake osascript): the test asks with `prompt: true` and stores the per-service line, the app's session answers `connector.list` (with the waiting line) and `conversation.send` while the Mac waits at a prompt, a call runs on the Mac, a refused service is an error result, and an offline Mac is named while the connection stays connected.
- The app offers This Mac first only on a Mac the server can reach, sends the device id as the `mac` field, keeps the password way second, and ui-audit covers `connect-apps-icloud`, `connect-apps-icloud-password`, and `connect-apps-icloud-allowed` in light and dark.
