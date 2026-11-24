# 0035. Files from a bot, and artifacts

- Status: draft
- Milestone: M2
- Related: specs [0013](0013-m2-workspace-shell.md) (panes, the browser pane), [0020](0020-memory-and-artifacts.md) (the bot folder), [0027](0027-maru-server.md) §2.8 (media)
- Reference: Claude's artifacts (a page a model makes opens beside the conversation and runs there). No code was copied.

## Goal

A bot can hand over a file, and it can hand over a small interactive page. The file arrives in the conversation. The page opens beside the conversation and runs there, cut off from the rest of the app and from the user's signed-in sites.

## User stories

- I ask a bot for a report and get the file in the conversation, where I can open or save it.
- I ask a bot for a calculator, a chart, or a dashboard and it opens next to the chat, and I can click around in it.
- I ask for a change and get a new version below, with the old one still there.
- A page a bot made cannot read my files, my other conversations, or the sites I am signed in to.

## Scope

| In                                                                                           | Out                                                      |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `maru send --file` attaches a file, or a folder with `index.html`, to the message            | Building or bundling a folder before it is sent          |
| An HTML, Markdown, or SVG attachment is an artifact: a card in the message, opened in a pane | Editing an artifact in place, or by selecting part of it |
| The page runs in its own session with a fixed list of script hosts                           | Sharing or publishing an artifact                        |
| A list of the account's artifacts: `artifact.list`, `maru artifact ls`, the command palette, and a chat's Artifacts menu | Deleting, renaming, or pinning an artifact |
| A page may put plain text into the composer it was opened from; the user sends it           | Reading the chat, storage, or a model call from a page   |

## Design

### A file a bot sends

`maru send --file <path>` (method `conversation.post`, `post: "file"`) copied only the file's name and size into the message, so a client showed the name as text and had no file.

The server now stores the file as media (spec 0027 §2.8) and lists it in the message's `attachments`, as a user's upload is. The path rules do not change: the file is inside the bot folder, is a regular file, is not the sealed store, and is at most 100 MB. The media type comes from the file name's extension; an unknown extension is `application/octet-stream`.

A client draws the attachment as it draws a user's: an image as a preview, anything else as a file chip with Open and Save.

### A folder of files

`maru send --file <folder>` sends a folder as one artifact when the folder contains `index.html`. The server stores each regular file as media. The attachment is one card: `name` is the folder's basename, `type` is `text/html`, `size` is the total number of bytes, and `media` is the media id of `index.html`. A new optional field lists the files:

```json
{ "path": "js/app.js", "mediaId": "<sha256>", "mimeType": "text/javascript", "size": 12 }
```

`files` has at most 200 entries, always includes `index.html`, and is omitted for a single file. Paths are relative, use `/`, and have no `..` or `.` segment. The same bytes share one media id, so two list entries may name one id. `PROTOCOL_VERSION` stays 1. An older app still accepts a single-file attachment, because that message has no new field. An older app rejects a folder message (`unknown field`) until it is updated, so the app ships before a server that sends `files`.

Limits, all refused with a clear message: more than 200 files, more than 100 MB in total, no `index.html` at the top of the folder, a path that is not a regular file, a symlink (one that leaves the folder says so; one that stays inside is still refused), and the sealed store (`secrets.enc`), including a hard link to it. Directories are walked and not counted. Hidden files count. A file whose real path leaves the folder is refused.

### An artifact

An attachment the app can show itself is an artifact: an HTML page (`text/html`, or a `.html`/`.htm` file name), a Markdown document (`text/markdown`, or `.md`/`.markdown`), or an SVG drawing (`image/svg+xml`, or `.svg`). A single file holds the whole artifact, except a folder sent as one page (see "A folder of files" above).

- **In the message** it is a card with the file's name and **Open**. An HTML card reads "Page"; a Markdown card reads "Document". The file chip's Save stays in the card's menu, and it saves the file as the bot sent it. A folder artifact uses this same card: the title is the folder's name, the kind is Page, and the size is the total of every file. Save on that card writes a `.zip` of the folder.
- **Open** puts the artifact in a pane beside the conversation, as a link opens a browser pane (spec 0013). Opening it again focuses the pane that already shows it.
- **An SVG drawing** keeps its thumbnail in the message, since a drawing is a picture, and its menu gains Open, which shows the drawing large in a pane.
- **A new version** is a new message with a new file. Nothing is replaced, so an older card still opens the older version. Within one conversation, files from the same sender with the same file name are versions of one artifact, oldest first: the card reads "Version 2 of 3", the newest adds "· Latest", and a card with no siblings shows no version text. **Open** on a version while a pane shows another version of the same artifact shows the chosen version in that pane instead of opening a second one; a version that is already shown focuses its pane. Versions are worked out in the desktop app from the messages it has loaded for the conversation, so there is no protocol or server change.

### A list of artifacts

An artifact can be opened again without scrolling back to its message.

`artifact.list` is a new read-only method. It does not change `PROTOCOL_VERSION` or any existing model, so an older app keeps working and simply never calls it. It reads attachments already stored on messages. It adds no table.

- The account can read every artifact in a conversation of a bot that is not archived. A bot cannot call the method. Replaced messages are left out.
- An artifact is the same kind of file the app opens in a pane: HTML (`text/html`, or `.html` / `.htm` when the type is `application/octet-stream`), Markdown (`text/markdown`, or `.md` / `.markdown`), or SVG (`image/svg+xml`, or `.svg`). Any other attachment is left out.
- The list is newest first. A message's later attachment comes before its earlier one when the time is the same, then the message id, so a page has a stable order.
- Params are all optional: `conversationId`, `botId`, `limit` (default 50, at most 200), and `before`. `conversationId` and `botId` together keep only artifacts that match both. An id the account cannot read (unknown, or an archived bot) is `not_found`. A conversation that belongs to a different live bot returns an empty page.
- The result is `{ artifacts, more, next? }`. Each artifact has the media id, file name, media type, size, conversation id, message id, sender (`{ kind: "user" }` or `{ kind: "bot", id }`), and time. The sender is the message's author bot when it has one, the user for a user message, and otherwise the conversation's bot. `next` is present only when `more` is true. It is an opaque cursor (`time`, message id, and attachment index, separated by tabs). The next page passes it back as `before`. A `before` that is not a cursor is `invalid_params`.

`maru artifact ls [--conversation <id>] [--bot <id>]` prints the newest page, one artifact per line: file name, media type, size, conversation id, message id, sender, and time. An empty page prints `no artifacts`.

The command palette's **Open artifact…** lists the same page (file name, conversation, date) and filters as the person types. Enter opens the chosen file in a pane, at the address for its kind. A chat's header has **Artifacts**, which lists only that conversation. Both stay hidden until a probe of `artifact.list` succeeds. A server that answers `unknown_method` (or says the method is not available) keeps them hidden. The app does not log that miss and does not ask again on a timer. A dropped connection is not treated as a missing method. The fake preview shows sample rows so the two lists can be screenshotted without a server.

### The three addresses

The app answers one of three addresses for a media id. Each is `text/html`, and each carries the same headers: the policy, `nosniff`, and `no-store`.

- `maru-artifact://<media id>/` is the stored file exactly as the bot wrote it. An HTML artifact is read here.
- `maru-artifact://<media id>/markdown` is a fixed page the app makes: the stored bytes read as UTF-8 and rendered as Markdown, a GFM table included.
- `maru-artifact://<media id>/svg` is a fixed page the app makes: the drawing alone in an `<img>` whose source is the stored bytes as a `data:` URL.

In both fixed pages the app supplies the frame, and the file supplies only its content: the style is inline, so the page needs no network at all.

### Where the page runs

The artifact is loaded from one of the addresses above, in a browser pane whose guest uses a session of its own (`persist:maru-artifacts`), not the browser pane's session.

- The session has no cookies or sign-ins from the user's browsing, and each artifact is its own origin, so one artifact cannot read another's storage.
- The guest has no Node and a sandboxed renderer. Its preload exposes one function, `window.maru.sendPrompt`, and nothing else. A browser pane's guest does not get that preload, so `window.maru` is undefined there.
- The app answers `maru-artifact:` requests from the media cache. For a single file, a path other than `/`, `/markdown`, `/svg`, or `/source` is `404`. For a folder, `maru-artifact://<entry media id>/<path>` serves the listed file with its own media type (text, JSON, and JavaScript gain `; charset=utf-8` when the type has no charset). The same headers apply, including the content security policy. A path that is not in the list is `404`. The path is percent-decoded as UTF-8 before it is compared with the list: `URL.pathname` leaves a space or a non-ASCII name encoded, and that encoded form is not the stored name, so a file named `노트.js`, `my file.js`, or `note 📄.js` is requested with that encoding and still matches. When the stored bytes cannot be read, the answer is an HTML page with status 404. It states the reason as plain text and has a Retry button that reloads the page. It is not a bare sentence. A path that contains `..`, including a percent-encoded `..`, is refused with `403` and the message `A path may not contain '..'.`, which is not a `404`. The browser collapses `..` before the request, so that refusal is checked on the raw URL. `/`, `/markdown`, `/svg`, and `/source` stay the entry file's own pages, so a file named `markdown`, `svg`, or `source` is shadowed by that page. Two folders whose `index.html` bytes are identical share one entry id; the newest message in the conversation wins, and loading an older page does not replace it.
- Requests to anything else are refused, except `https:` requests to these hosts, which is where a self-contained page gets its libraries and fonts: `cdnjs.cloudflare.com`, `cdn.jsdelivr.net`, `unpkg.com`, `cdn.tailwindcss.com`, `code.jquery.com`, `fonts.googleapis.com`, `fonts.gstatic.com`. `data:` and `blob:` URLs work.
- A link to an `http:` or `https:` page does not load in the artifact's pane. It opens in a browser pane, in the browser pane's session.
- The page asks for no permission (camera, microphone, location, notifications): every request is refused.
- A page that sets no background gets the web's default canvas (white unless the page opts into a dark scheme), not the app's surface.
- The pane never shows the `maru-artifact:` address. Where a browser pane has its address, it shows the page's own title, or "Page" when the page has none. That name is plain text: a click or ⌘L does not make it editable, and there are no address suggestions or search. Back, Forward, and Reload stay; Open in the system browser is not offered, since the page exists only in the app.
- The tab reads the page's own `<title>` once the page sets one. Before that, and for a page without a title, it reads the name of the file it was opened from without the `.html` extension (`report.html` gives "report"). A page opened without a file name reads "Page". The tab never shows the address or the media id, even when the page reports one of them as its title.
- Typing a web address into the artifact's pane is not supported. A link in the page opens in a browser pane, as above.

### Handing a message to the conversation

`window.maru.sendPrompt(text)` puts `text` in the composer of the conversation the page was opened from and focuses the composer. It does not send.

- `text` is plain text of at most 4000 characters. A value that is not a string, or a longer string, is refused.
- The call works only after the user has clicked or typed in the page. A call on load is refused, and so is a click the page scripts for itself.
- At most one call per second per page. A second call within a second is refused.
- If the page was not opened from a conversation that is open, the call rejects.
- The page cannot read the conversation, and it cannot call a model or a connector.

### Preview, Source, Copy, and Save

To the right of the page's name, the artifact pane has four icon buttons with labels for screen readers. A browser pane that shows a web page has none of them.

- **Preview** and **Source** switch the pane between the running page (`/`) and its source (`/source`). The pane keeps the page's name in both.
- **Source** is a page the app serves at `maru-artifact://<media id>/source`: the stored bytes, HTML-escaped, one line per row with its number, in a monospace font, inside fixed markup. The text can be selected and searched. Its content security policy allows no script and no request (`default-src 'none'`, an inline style sheet only), so nothing in the file runs there. Editing and syntax highlighting are out of scope.
- **Copy** asks the main process for the file's text (`artifacts:read-text`, which takes a media id and answers the text, or an error for a file over 5 MB or one that cannot be found), puts it on the clipboard, and shows "Copied" for a moment. An error shows next to the buttons.
- **Save…** saves the stored file through the same path as the file chip's Save, named after the page's title. For a folder artifact it writes a `.zip` (stored, not deflated) of every listed file, named after the page's title. Cancelling the dialog saves nothing. A page that is not a folder still saves the single file.

### What a bot is told

The fixed commands text (spec 0027 §2.5) and `skill:maru` say that `maru send --file` delivers a file, and that one self-contained `.html` file opens beside the chat as a page the user can use, with the list of hosts it may load scripts from. They also say that a folder with `index.html` is the same kind of page: the other files in the folder are scripts and data the page can fetch by path. They also say that the page may call `window.maru.sendPrompt(text)` to put plain text into the composer. The user sends it. The commands text does not mention the `.zip`.

### Page errors

A user can hand a broken page back to the bot that made it.

- **What is collected:** uncaught exceptions, unhandled promise rejections, console messages at the error level, and a failed load of the page itself. A console message below the error level is ignored, and so is a load the page aborted itself (`ERR_ABORTED`). Failed requests inside the page are not collected, and neither is anything from a browser pane that is not an artifact.
- **Caps:** at most 20 errors, newest kept, 500 characters each. A report to the bot carries at most 5 of them and 2000 characters.
- **Cleared on reload:** a new page load starts an empty list, so the bar describes what the current page reported.
- **Shown as plain text only:** the bar names the count, and **Show** lists the messages as text. Page output is never drawn as markup.
- **Ask the bot to fix it** fills the composer of the conversation the page was opened from, and never sends. A page opened in an earlier run of the app has no such conversation, so the button is disabled and says why. A draft the user already typed is kept, with the report after it.

## Security

- A page is code a model wrote. It gets nothing the browser pane would not give a random web page, and less: no user cookies, and no network beyond the listed hosts.
- The one addition is a small preload on the artifact session only. It puts `window.maru.sendPrompt` on the page and nothing else: no Node, no IPC object, and no other function. A browser pane does not get this preload, so `window.maru` is undefined there.
- A page can write text into the composer. That is the threat: the text can be misleading, and a person might send it without noticing. It is acceptable because the call never sends. The text is plain, at most 4000 characters, and it sits in the composer for the user to read. The page can do this only after the user has clicked or typed in the page, so a script cannot fill the composer on load, and at most once a second. If the page was not opened from an open conversation, the call rejects.
- The file's bytes are stored as they were sent, and Save saves them as they were sent. A folder Save packs those same bytes into a `.zip`; it does not rewrite them. The app does not rewrite an HTML artifact. A request whose path contains `..` is refused and does not read another file. A Markdown or SVG artifact is read from those same bytes and drawn inside a fixed page the app makes: raw HTML in the Markdown is shown as text, and a script inside an SVG does not run, because the drawing is loaded as an image and never inlined into the page.
- An HTML file a user attaches to their own message is drawn the same way and runs under the same rules.

## Test plan

- Server: a file post stores media, binds it to the conversation, and the rendered message has one attachment with the name, type, and size. A file outside the bot folder and the sealed store are refused as before. A folder with `index.html`, `app.js`, and `data.json` is one attachment whose `files` list those paths, whose `media` is `index.html`, and whose media rows are bound to the conversation. A single file omits `files`. A folder with no `index.html`, a folder over 200 files or over the byte limit, a symlink that points outside, a symlink that stays inside, and a hard link to the sealed store are refused with a clear message. `artifact.list` returns only artifacts of conversations the account can read, newest first, and pages with `before` without a gap or a repeat. A bot caller is forbidden. `maru artifact ls` prints that page.
- Protocol: an attachment without `files` still parses. A `files` entry accepts `index.html` and `js/app.js` and refuses `../secret`, a leading slash, and 201 entries.
- Desktop: the command palette's Open artifact… opens the chosen artifact in a pane, and a chat's Artifacts menu lists only that conversation. Against a server without the method, neither entry is shown and the miss is not logged again on a timer.
- Desktop: an HTML, Markdown, or SVG attachment draws a card and Open asks for a pane at the matching address with the file's name; another type draws a chip. A file whose name has Korean, a space, or an emoji opens the same way, and a folder file with such a name is served at its percent-encoded path. A file that cannot be read shows the reason and Retry. The `/markdown` page renders a heading and a GFM table and shows raw HTML as text, the `/svg` page holds the drawing in an `img` and no script, a path outside the reserved pages is `404` when no folder is registered, and every answer carries the policy. A registered folder serves `app.js` and `data.json` with their own types, answers `404` for a path that is not listed, and answers `403` for a raw path that contains `..`. Save of a folder writes a `.zip`; Save of a single file still writes that file. The `/source` response escapes the file, numbers its lines, and allows no script; `artifacts:read-text` refuses a file over 5 MB; the pane's controls switch, copy, and save, and a web page's pane has none of them. The request filter allows the artifact's own addresses and a listed host, and refuses any other URL. A navigation to an `https:` page is handed to a browser pane. An artifact that logs an error shows the bar, Show lists the message, a reload clears it, and a browser pane does not; Ask the bot to fix it fills the origin conversation's composer without sending, keeping a draft that was already there. An artifact tab reads the page's `<title>`, else the file name, else "Page", and never the address or the media id. A call to `window.maru.sendPrompt("Option B")` after a click fills that conversation's composer with "Option B" and sends nothing. A call on load, a second call within a second, and a text over 4000 characters are refused. `window.maru` is undefined in a browser pane, and on an artifact it has only `sendPrompt`.
- End to end (`npm run e2e:get-started`): against a real daemon and the real app, a bot's `maru send --file page.html` arrives as a card, Open loads it in the artifact session, the page's script runs, and its request to another site is refused. A button on the page that calls `window.maru.sendPrompt("Option B")` fills the composer with that text and sends nothing. A folder `board` with `index.html`, `app.js`, and `data.json` arrives as one card; Open runs the page, `fetch("data.json")` succeeds, the script runs, and a missing path is `404`.

## Open questions

1. Decided. A folder with `index.html` is one artifact. See "A folder of files". Editing those files after sending stays out of scope.
2. Whether the pane should drop the address row, leaving Back, Forward, and Reload beside the tab.
