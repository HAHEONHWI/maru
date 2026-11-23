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

| In | Out |
| --- | --- |
| `maru send --file` attaches the file to the message | A page made of several files (a folder with assets) |
| An HTML attachment is an artifact: a card in the message, opened in a pane | Editing a page in place, or by selecting part of it |
| The page runs in its own session with a fixed list of script hosts | A list of all artifacts, sharing, publishing |
| Other attachments keep the file chip | Storage, model calls, or connectors from inside a page |

## Design

### A file a bot sends

`maru send --file <path>` (method `conversation.post`, `post: "file"`) copied only the file's name and size into the message, so a client showed the name as text and had no file.

The server now stores the file as media (spec 0027 §2.8) and lists it in the message's `attachments`, as a user's upload is. The path rules do not change: the file is inside the bot folder, is a regular file, is not the sealed store, and is at most 100 MB. The media type comes from the file name's extension; an unknown extension is `application/octet-stream`.

A client draws the attachment as it draws a user's: an image as a preview, anything else as a file chip with Open and Save.

### An artifact

An attachment whose type is `text/html` is an artifact. One file holds the whole page: markup, styles, scripts, and data.

- **In the message** it is a card with the page's name and **Open**. The file chip's Save stays in the card's menu.
- **Open** puts the page in a pane beside the conversation, as a link opens a browser pane (spec 0013). Opening it again focuses the pane that already shows it.
- **A new version** is a new message with a new file. Nothing is replaced, so an older card still opens the older page.

### Where the page runs

The page is loaded from `maru-artifact://<media id>/<file name>` in a browser pane whose guest uses a session of its own (`persist:maru-artifacts`), not the browser pane's session.

- The session has no cookies or sign-ins from the user's browsing, and each artifact is its own origin, so one page cannot read another page's storage.
- The guest has no Node, no preload from the app, and a sandboxed renderer, like every browser pane guest.
- The app answers `maru-artifact:` requests from the media cache. A path other than the artifact's own file is `404`.
- Requests to anything else are refused, except `https:` requests to these hosts, which is where a self-contained page gets its libraries and fonts: `cdnjs.cloudflare.com`, `cdn.jsdelivr.net`, `unpkg.com`, `cdn.tailwindcss.com`, `code.jquery.com`, `fonts.googleapis.com`, `fonts.gstatic.com`. `data:` and `blob:` URLs work.
- A link to an `http:` or `https:` page does not load in the artifact's pane. It opens in a browser pane, in the browser pane's session.
- The page asks for no permission (camera, microphone, location, notifications): every request is refused.
- A page that sets no background gets the web's default canvas (white unless the page opts into a dark scheme), not the app's surface.
- The pane never shows the `maru-artifact:` address. Its tab reads "Page". Where a browser pane has its address, it shows the page's own title, or "Page" when the page has none. That name is plain text: a click or ⌘L does not make it editable, and there are no address suggestions or search. Back, Forward, and Reload stay; Open in the system browser is not offered, since the page exists only in the app.
- Typing a web address into the artifact's pane is not supported. A link in the page opens in a browser pane, as above.

### Preview, Source, Copy, and Save

To the right of the page's name, the artifact pane has four icon buttons with labels for screen readers. A browser pane that shows a web page has none of them.

- **Preview** and **Source** switch the pane between the running page (`/`) and its source (`/source`). The pane keeps the page's name in both.
- **Source** is a page the app serves at `maru-artifact://<media id>/source`: the stored bytes, HTML-escaped, one line per row with its number, in a monospace font, inside fixed markup. The text can be selected and searched. Its content security policy allows no script and no request (`default-src 'none'`, an inline style sheet only), so nothing in the file runs there. Editing and syntax highlighting are out of scope.
- **Copy** asks the main process for the file's text (`artifacts:read-text`, which takes a media id and answers the text, or an error for a file over 5 MB or one that cannot be found), puts it on the clipboard, and shows "Copied" for a moment. An error shows next to the buttons.
- **Save…** saves the stored file through the same path as the file chip's Save, named after the page's title.

### What a bot is told

The fixed commands text (spec 0027 §2.5) and `skill:maru` say that `maru send --file` delivers a file, and that one self-contained `.html` file opens beside the chat as a page the user can use, with the list of hosts it may load scripts from.

## Security

- A page is code a model wrote. It gets nothing the browser pane would not give a random web page, and less: no user cookies, and no network beyond the listed hosts.
- The file's bytes are served as stored. The app does not rewrite the page.
- An HTML file a user attaches to their own message is drawn the same way and runs under the same rules.

## Test plan

- Server: a file post stores media, binds it to the conversation, and the rendered message has one attachment with the name, type, and size. A file outside the bot folder, a folder, and the sealed store are refused as before.
- Desktop: an HTML attachment draws a card and Open asks for a pane at the artifact URL; another type draws a chip. The `/source` response escapes the file, numbers its lines, and allows no script; `artifacts:read-text` refuses a file over 5 MB; the pane's controls switch, copy, and save, and a web page's pane has none of them. The request filter allows the artifact's own file and a listed host, and refuses any other URL. A navigation to an `https:` page is handed to a browser pane.
- End to end (`npm run e2e:get-started`): against a real daemon and the real app, a bot's `maru send --file page.html` arrives as a card, Open loads it in the artifact session, the page's script runs, and its request to another site is refused.

## Open questions

1. A page made of several files. A folder could become one artifact with a file list, each file stored as media.
2. Whether the tab should show the page's title too, and whether the pane should drop the address row, leaving Back, Forward, and Reload beside the tab.
