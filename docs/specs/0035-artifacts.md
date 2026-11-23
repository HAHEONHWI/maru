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

### What a bot is told

The fixed commands text (spec 0027 §2.5) and `skill:maru` say that `maru send --file` delivers a file, and that one self-contained `.html` file opens beside the chat as a page the user can use, with the list of hosts it may load scripts from.

### Page errors

A user can hand a broken page back to the bot that made it.

- **What is collected:** uncaught exceptions, unhandled promise rejections, console messages at the error level, and a failed load of the page itself. A console message below the error level is ignored, and so is a load the page aborted itself (`ERR_ABORTED`). Failed requests inside the page are not collected, and neither is anything from a browser pane that is not an artifact.
- **Caps:** at most 20 errors, newest kept, 500 characters each. A report to the bot carries at most 5 of them and 2000 characters.
- **Cleared on reload:** a new page load starts an empty list, so the bar describes what the current page reported.
- **Shown as plain text only:** the bar names the count, and **Show** lists the messages as text. Page output is never drawn as markup.
- **Ask the bot to fix it** fills the composer of the conversation the page was opened from, and never sends. A page opened in an earlier run of the app has no such conversation, so the button is disabled and says why. A draft the user already typed is kept, with the report after it.

## Security

- A page is code a model wrote. It gets nothing the browser pane would not give a random web page, and less: no user cookies, and no network beyond the listed hosts.
- The file's bytes are served as stored. The app does not rewrite the page.
- An HTML file a user attaches to their own message is drawn the same way and runs under the same rules.

## Test plan

- Server: a file post stores media, binds it to the conversation, and the rendered message has one attachment with the name, type, and size. A file outside the bot folder, a folder, and the sealed store are refused as before.
- Desktop: an HTML attachment draws a card and Open asks for a pane at the artifact URL; another type draws a chip. The request filter allows the artifact's own file and a listed host, and refuses any other URL. A navigation to an `https:` page is handed to a browser pane. An artifact that logs an error shows the bar, Show lists the message, a reload clears it, and a browser pane does not; Ask the bot to fix it fills the origin conversation's composer without sending, keeping a draft that was already there.
- End to end (`npm run e2e:get-started`): against a real daemon and the real app, a bot's `maru send --file page.html` arrives as a card, Open loads it in the artifact session, the page's script runs, and its request to another site is refused.

## Open questions

1. A page made of several files. A folder could become one artifact with a file list, each file stored as media.
2. Whether the tab should show the page's title too, and whether the pane should drop the address row, leaving Back, Forward, and Reload beside the tab.
