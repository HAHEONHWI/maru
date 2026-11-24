# 0040. Document artifacts, and the migration from Notion and the vault

- Status: draft (design for review)
- Milestone: M3 (Notes and knowledge + migration)
- Issue: [#802](https://github.com/chaeyn/maru/issues/802)
- Related: [PRODUCT.md](../PRODUCT.md) §3, §4, §5, §6, §8, §9 (M3 row), §12 questions 2 and 3; spec [0035](0035-artifacts.md) (file artifacts, the card, the list); spec [0027](0027-maru-server.md) (§2.1 process, §2.4 protocol, §2.8 media, §2.11 storage decision, §3.1 layout, §3.2 tables and backup); spec [0028](0028-connectors.md) (connectors, plugins, connector output is data); spec [0038](0038-main-device.md) (the move); spec [0013](0013-m2-workspace-shell.md) (panes and tab groups); spec [0023](0023-optimistic-mutations.md) (client-made ids and keys); ADR [0016](../adr/0016-notes-in-maru-server.md); the task list in [0040-notes-and-knowledge-plan.md](0040-notes-and-knowledge-plan.md)

## Goal

Maru replaces Notion and the Obsidian vault that a separate MCP server serves today. The person writes Markdown documents in the artifact pane, the same pane that opens a file a bot sent (spec 0035). A document is an artifact. The person links documents, searches them, and keeps database-style collections. Documents keep working offline and merge after reconnect. Outside agents (Claude Code and others) search, read, and write the same documents through an MCP endpoint, so the old knowledge-vault server can be turned off. Everything in Notion and in the vault moves once, as document artifacts, with a report that proves nothing is missing, and then both connections are removed.

Where PRODUCT.md says notes, this spec means these document artifacts. ADR 0016 is unchanged: a document is still a Yjs document in Maru Server.

The M3 done criteria (PRODUCT.md §9) are the acceptance test of this spec:

1. Home server storage, Yjs sync, and an offline cache.
2. Markdown editing, links, search, and database-style collections.
3. Existing agents read and write through the MCP endpoint.
4. A full migration of the Notion workspaces and the knowledge vault, with a report that checks for missing items.
5. The Notion and knowledge-vault connections are removed.

## Decisions

| # | Question | Decision |
| --- | --- | --- |
| 1 | Where does the data service run? | Inside Maru Server: the same daemon, the same `maru.db`, the same WebSocket. No second process |
| 2 | Database engine | SQLite through `node:sqlite`, as for the rest of Maru Server (owner decision, PRODUCT.md §12 question 3) |
| 3 | What is the body of a document? | Markdown text, held in a Yjs document. Not blocks |
| 4 | What is a collection? | A document whose children are its rows. Its schema and views live in its own Yjs document |
| 5 | Link form | `[Title](maru://note/<id>)`. `[[Title]]` is accepted from people, agents, and imports, and the server turns it into the id form when the title resolves |
| 6 | Search | FTS5 with the `trigram` tokenizer, plus a scan for query words shorter than three characters |
| 7 | Sync | Yjs updates over the existing WebSocket, base64url in JSON frames. Live updates only to connections that opened the note |
| 8 | Desktop offline cache | Files in the main process: one state file and one pending-update log per note |
| 9 | Backed-up state | A daily scheduled `maru backup` into a folder on another disk. A document is backed up when the last backup holds its last change |
| 10 | MCP endpoint | Served by Maru Server: Streamable HTTP at `/mcp` with a bearer token per agent, and `maru mcp` over stdio on the main device. Tool names match the knowledge-vault server |
| 11 | Bots and documents | A built-in `notes` plugin whose connector is `maru mcp`. The loop gains no tool. The plugin id stays `notes` |
| 12 | Notion import | The Notion API, with the workspace's Markdown export used only as the inventory to check against |
| 13 | Obsidian import | Read the vault folder directly on the main device |
| 14 | Duplicates | Identical notes are imported once and both sources point to the one note. Notes that only share a title are both kept and listed |
| 15 | Removing the old connections | Proposal for owner confirmation: 14 days read-only, a final re-import, then remove (Migration, Removing the two connections) |
| 16 | What is an artifact? | One object with two kinds (spec 0035). A file artifact is media on a message. A document artifact is a Markdown document in this store. One pane and one list show both |
| 17 | What does the UI call it? | **Artifact** and **Document**. **Collection** when the stored kind is `collection`. The word "note" is not a user-facing string. `note.*`, the `notes` tables, `maru note`, and the MCP tool names stay, with no aliases |
| 18 | A bot sends Markdown | Spec 0035. One document per conversation and NFC file name. A later send revises it. A person's Markdown attachment stays a file artifact |
| 19 | Where does a document open? | The artifact pane. `doc:<id>` is a document, `list` is the artifact list, and `file:<maru-artifact URL>` is a file artifact. Layout version 4 |
| 20 | Korean names and titles | File names and document titles are NFC before they are stored, compared, or shown (#798) |

## User stories

- I write a document on my Mac on a train with no network. The header says "Saved on this Mac". When I reconnect it says "Saved on server", and the next morning "Backed up".
- I type `[[` and the title of another document, and the link still works after I rename that document.
- I open a document and see which documents link to it.
- I search for a two-syllable Korean word and find the document that has it in the middle of a sentence.
- I keep my reading list as a collection with a status, a rating, and a relation to authors, and look at it as a table or as a board by status.
- Claude Code on my laptop searches my documents and appends to my inbox through MCP, with the same tool names it used with the vault.
- My assistant bot looks up a project document before it answers.
- An agent rewrote a document badly. I press **Undo** on the "Edited by an agent" line and the document is back.
- A bot sends `notes.md`. I edit it. The bot sends that file name again and I am still in the same document.
- I run the import once per Notion workspace and once for the vault, read the report, see zero missing items, and turn the old tools off. The imported pages are documents in the artifact list.

## Scope

| In | Out (M3) |
| --- | --- |
| Document artifacts with a Markdown body, a title, properties, nesting, and a trash. They open in the artifact pane with file artifacts (spec 0035) | Web and iOS clients (M5, M6). The protocol is ready for them |
| Yjs sync, an offline cache on Desktop, and the three save states | Cursors and presence of other devices |
| Links, backlinks, unresolved links, and attachments as media | Embedded notes drawn inline (an embed is drawn as a link card) |
| Full-text search on the server, title search offline | Full-text search offline, semantic or vector search |
| Collections: typed properties, relations, table, board, and list views | Calendar and gallery views (calendar comes with M4), live formulas and rollups, templates |
| Revisions for writes by agents, bots, and imports, with **Undo** | A full page history with a timeline |
| A daily scheduled backup to a folder | Upload to off-site storage, encrypted backups (open question 3) |
| The MCP endpoint with tokens, and the `notes` plugin for bots | MCP resources, prompts, and OAuth for the endpoint |
| Import from Notion and Obsidian, the report, and the removal plan | Two-way sync with Notion or a vault, comments, Notion synced blocks as live blocks |

## Design

**Names.** A person sees an artifact. The editable Markdown kind is a document. In the sections below, a note is the stored row behind a document: the `notes` table and the `note.*` methods. Those names do not appear in the app. Spec 0013 left editor and notes panes to M3. Those panes are the artifact pane in §5.1.

### 1. Where the data service runs

The data service is a module of Maru Server, `apps/server/src/notes/`, in the same `maru serve` process on the main device. It uses the same `maru.db`, the same `media/` folder, the same WebSocket, the same device signatures, and the same `events` log.

Reasons:

- **One owner per fact** (spec 0027 rule 1). A second process would need its own listener, its own authentication, its own backup, and a way to write the same database from two processes.
- **Backup, the move, and resume work with no new code.** `maru backup` copies `maru.db` and `media/`. The move of spec 0038 carries the backup archive. A client resumes notes from the same `seq` it resumes chats from.
- **Bots reach notes in-process.** The `notes` connector (§6) is the same handler that serves outside agents.
- **The load is small.** One user, a few devices, and Yjs work that is proportional to each edit. Compaction and re-indexing run in the daily job.

The cost is that a slow note operation shares the event loop with chat. Every note operation is bounded: a push is at most 1 MB, a sync batch is at most 100 notes or 4 MB, and the server keeps at most 64 Yjs documents in memory (least recently used, dropped after 10 idle minutes).

PRODUCT.md §5 drew the data service as its own box. That box is now a module inside Maru Server.

### 2. Data model

#### 2.1 The Yjs document of a note

Every note is one Yjs document. The document is the source of truth for what a person edits. The server derives everything else from it.

| Shared type | Name | Holds |
| --- | --- | --- |
| `Y.Text` | `title` | The title, plain text, one line |
| `Y.Text` | `body` | The body, Markdown |
| `Y.Map` | `props` | Property values, keyed by property id. A value is JSON (below) |
| `Y.Map` | `schema` | Collections only: property id to definition |
| `Y.Array` | `views` | Collections only: view definitions in order |

The body is Markdown, not a tree of blocks. The editor is CodeMirror, which edits text. The vault is Markdown. Agents read and write Markdown. Notion blocks convert to Markdown at import (§7.3). A block tree would need its own editor, its own export, and a conversion for every agent call.

Structure is not in the document: the parent, the position among siblings, and the trash state are columns that change only through methods (§3.5). A method can refuse a move that makes a cycle. A concurrent Yjs edit cannot be refused.

#### 2.2 Tables

The migration that creates these tables also creates the setting `data.id`, a random id for this data directory when none exists. It travels with backup, restore, and the move, and clients key their caches on it (§3.6).

| Table | Key columns |
| --- | --- |
| `notes` | id (client-made), kind (`page` / `collection`), parent (note id or null), position (fractional index text), title, body (derived Markdown), props (derived JSON), schema (derived JSON, collections only), views (derived JSON, collections only), ystate (BLOB, the compacted Yjs state), update seq (the last `note_updates.seq` merged or appended), created, updated, updated by (device, token, bot connector, or import), trashed at, derived at, conversation (conversation id or null), name (NFC file name or null) |
| `note_updates` | seq (`INTEGER PRIMARY KEY AUTOINCREMENT`, server-wide for notes), note, update (BLOB), device or token, created |
| `note_links` | from note, to note (null when unresolved), target text (the title or path as written), kind (`link` / `embed` / `relation`), property id (relations only) |
| `note_media` | note, media id. One row per attachment the body or a `files` property references |
| `note_revisions` | id, note, body (Markdown before the write), props (JSON before the write), author (token name, `notes connector`, or `import:<source>`), created |
| `notes_fts` | FTS5, `tokenize='trigram'`, columns title, body, props text; external content on `notes` |
| `backups` | id, started, finished, file, size, notes seq (the highest `note_updates.seq` in the copy), error |
| `mcp_tokens` | id, name, scope (`read` / `write`), hash (sha256 of the token), created, last used, revoked |
| `import_runs` | id, source kind (`notion` / `obsidian`), label, started, finished, phase, counts (JSON), report path |

`import_sources` (spec 0027 §3.2, migration 14) gains the kinds `notion` and `obsidian`. Its source id is the Notion page, database, or block id, or the vault path of a file.

`conversation` and `name` are set only when a bot's Markdown send creates the document (spec 0035). A document the person creates, and a document an import creates, leaves both null. A later migration adds the two columns and a unique index on `(conversation, name)` where `trashed_at` is null. `note.list` includes both fields. An older app rejects a row that includes them until it is updated, so the app ships before a server that sends them. `PROTOCOL_VERSION` stays 1. The derived title is NFC. The Yjs title is normalized to NFC when a bot send or the editor writes it.

The trash keeps a note for 30 days. The daily job purges it after that, with its updates, links, revisions, and media references.

#### 2.3 Derived columns

The server applies each push to its copy of the document, then derives the row at most once per note per second, and at the latest 5 seconds after the first change of a burst:

1. `title`, `body`, `props`, `schema`, and `views` from the document.
2. `note_links` and `note_media` from the body, parsed with `@lezer/markdown`, the parser the editor uses. The server and the editor agree on what is a link because they share the parser.
3. `notes_fts` for the note.
4. One stored `note` event when any derived column changed.

A push that only adds Yjs metadata changes no derived column and stores no event.

#### 2.4 Links

The stored link form is a Markdown link with a Maru address: `[Project plan](maru://note/01JD…)`, optionally with a heading, `maru://note/01JD…#Decisions`. A rename does not break it, other Markdown tools read it, and agents copy it.

`[[Title]]`, `[[Title|label]]`, and `[[Title#Heading]]` are accepted. When a person types `[[`, the editor completes the title and inserts the id form. When an agent writes a body through MCP, the server replaces each `[[…]]` whose title resolves to exactly one note with the id form before it applies the write. A `[[…]]` that does not resolve stays as text and is an unresolved link: it has a `note_links` row with `to` null and its target text. It is drawn as an unresolved link, and it resolves when a note with that title or alias appears. The server does not rewrite text to resolve it.

A title resolves by exact match, then case-insensitive match, then the `aliases` property. Two candidates leave the link unresolved and the editor offers both.

Backlinks are `SELECT … FROM note_links WHERE to = ?`, with the line around each link as the snippet.

#### 2.5 Collections

A collection is a note with kind `collection`. Its rows are its child notes. Each row is a full note with a body. Its schema and views are in its own document, so a person can change them offline.

Property types:

| Type | Value in `props` |
| --- | --- |
| `text` | Markdown inline text |
| `number` | number, with a display format in the schema |
| `select`, `multi_select` | option id, or a list of option ids. Options have a name, a colour, and an optional group (Notion's status groups) |
| `date` | `{ start, end?, timeZone? }`, ISO dates or date-times |
| `checkbox` | boolean |
| `url`, `email`, `phone` | string |
| `relation` | list of note ids, in a collection the schema names. A paired property on the other collection reads the same edges in reverse |
| `files` | list of media ids |
| `created`, `updated` | read from the row, not stored in `props` |
| `snapshot` | a value copied at import from a Notion formula, rollup, person, or unique id. Shown read-only with its origin |

Relation edges are `note_links` rows of kind `relation`, so the paired property and the backlinks list come from one table. Editing the paired side writes the edge on the owning side.

A page outside a collection can have properties too, with types inferred at import. Vault front matter lands there (§7.4).

Views have a type (`table`, `board`, or `list`), filters (a list joined by AND, each one property, operator, and value), sorts, visible properties in order, and for a board the `select` property that groups it. Clients filter and sort from the cached `props`. `collection.query` does the same on the server for MCP and for later clients, with `json_extract` on `notes.props`. A collection of a few thousand rows needs no index of its own. An index table per property is not built.

A property definition is a JSON object with `type` and `name`. A `number` may set `format` (display only). A `select` or `multi_select` has `options`, each `{ id, name, color, group? }` (colour is the `color` field). A `relation` has `collection`, `paired`, and `owner`. The side whose `owner` is not `false` stores the edges in `note_links`. The paired side reads those edges in reverse. An edit of the paired property is written onto the owning rows, then removed from the paired document. A `snapshot` has `origin` (`formula`, `rollup`, `person`, `unique_id`, or another import origin). `created` and `updated` are the row columns and are not stored in `props`.

A value of the wrong type is kept and shown as `{ invalid: true, value }` with the original value. It is not dropped. A snapshot is stored as the copied value and derived as `{ readOnly: true, origin, value }`. Keys that are not in the schema stay. Rows in the trash are left out of `collection.query`.

A view is `{ id, name, type, filters?, sorts?, properties?, group? }` with `type` of `table`, `board`, or `list`. Each filter is `{ property, operator, value? }`. Operators are `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `is_empty`, and `is_not_empty`. A sort is `{ property, direction }` with `direction` of `asc` or `desc`. `properties` lists the visible ids. `group` is the `select` property a board groups by. `collection.query` returns `{ rows, groups, nextCursor }`. Each row is `{ id, title, position, props, created, updated }`. `groups` is null except for a board, which groups the page by option order. The default limit is 100 and the maximum is 10,000. The cursor is opaque. Filters or sorts passed on the call replace the view's. The query uses `json_extract` on `notes.props`, except `created` and `updated`, which use the columns.

`maru note new` accepts `--props`, `--schema`, and `--views` as JSON. `maru collection query <id>` accepts `--view`, `--filter`, `--sort`, `--limit`, and `--cursor`. A board view prints one group name per block and the rows under it. An empty group name is printed as `(none)`.

#### 2.6 Attachments

An attachment is media (spec 0027 §2.8): stored once by sha256, uploaded with `PUT /media`, read with `GET /media/<id>`. The body references it as `![name](maru://media/<sha256>)` for an image, or `[name](maru://media/<sha256>)` for any other file. `note_media` keeps the reference, and the daily job that removes unreferenced media counts `note_media` rows as references.

The id is the hash of the bytes, so Desktop computes it before upload. An image pasted offline goes into the cache's pending media folder, the link is written at once, and the upload runs on reconnect. The 100 MB limit of the tunnel stays. A larger file is refused with that reason.

#### 2.7 Search

`notes_fts` uses the FTS5 `trigram` tokenizer. Measured with `node:sqlite` (SQLite 3.53) in this design:

| Query | Text has | `unicode61` | `trigram` |
| --- | --- | --- | --- |
| `출시 일정` | `출시 일정을` | not found (the token is `일정을`) | found |
| `일정을` | `일정을` | found | found |
| `출시` | `출시 일정을` | found | not found (shorter than three characters) |

The default tokenizer splits on spaces, and Korean attaches particles to words, so it misses most phrases. `trigram` matches any substring of three or more characters. For a query word shorter than three characters, `note.search` scans `title` and `body` with `instr` over the notes that the other words already matched, or over all notes when the query has no longer word. At a few thousand notes the scan is a few tens of milliseconds (estimate). A result has the note, the title, the parent path, a snippet with the match marked, and `updated`. Titles rank above bodies, and newer notes rank above older ones on a tie.

#### 2.8 Revisions

Before the server applies a write from MCP, from the `notes` connector, or from an import that changes an existing note, it stores the note's body and props in `note_revisions`. A person's own typing makes no revision. Their protection is Yjs and the backup. `maru note write` is that write on the command line: it sends `author: local` on `note.push`, and the server stores the revision when the body or the props change. A push with no author stores none.

The artifact pane shows "Edited by `<author>` at `<time>`" with **Undo** while the newest revision is under 30 days old. **Undo** is `note.revert`, which applies the old text as a diff, so typing that came after the agent's write and outside its range survives. Revisions are trimmed after 30 days by the daily job. A bot Markdown send stores its revision with author `bot:<bot id>` (spec 0035).

### 3. Sync

#### 3.1 Methods and events

The methods follow spec 0027 §2.4: JSON frames, client-made ids, and a `key` on every method that changes something. The `hello` result gains `dataId` (§2.2), so a client knows at connect which install it reached. A hello that omits `dataId` still parses.

| Method | Params, result |
| --- | --- |
| `note.list` | `{}` → every note's id, kind, parent, position, title, props, schema, views, update seq, updated, trashed at, plus `eventSeq`, `dataId`, and `backup: { at, notesSeq }` |
| `note.create` | `{ id, kind, parent, position, title?, body?, props?, schema?, key }` → the list row |
| `note.sync` | `{ notes: [{ id, stateVector }] }`, at most 100 → `{ notes: [{ id, update, stateVector }] }`, the update holding what the client lacks |
| `note.push` | `{ id, update, key, author? }` → `{ seq }` after the update is committed. An `author` stores a revision first when the body or the props change (§2.8) |
| `note.open`, `note.close` | `{ id }` → `{}`. Live updates for that note go to this connection while it is open |
| `note.move` | `{ id, parent, position, key }` → the list row. Refused with `conflict` when it would make a cycle, or when it would put a row under a note that is not its collection. A missing note or parent is `not_found` |
| `note.trash`, `note.restore` | `{ id, key }` → the list row. Trash and restore take the subtree. A note already in that state is left as it is |
| `note.search` | `{ query, limit?, within? }` (§2.7) |
| `note.backlinks` | `{ id }` |
| `note.revisions`, `note.revert` | `{ id }` → `{ revisions }` newest first, each with id, author, created, body, and props. `{ id, revision, key }` → `{ seq }`. Revert applies the old body as a diff |
| `collection.query` | `{ id, view?, filters?, sorts?, limit?, cursor? }` |
| `note.import` | the import batch (§7.2) |
| `mcp.token.list / add / remove` | §6.2 |
| `backup.status`, `backup.schedule` | §4.1 |

| Event | Stored | Data |
| --- | --- | --- |
| `note` | yes | the list row as it is now, without the body (spec 0027 §2.4: `events` keeps the type and the id). The body is read with `note.sync`. A purged note replays as a delete |
| `note.update` | no | `{ id, update, origin }`, only to connections that opened the note, and not to the connection that pushed it |
| `backup` | yes | the newest `backups` row |

Settings parity (spec 0027 §2.4) applies with one change: `note.sync`, `note.push`, `note.open`, and `note.close` move Yjs bytes and have no use on a command line. They join `hello` on the parity test's list of exceptions. Every other method has a `maru` command: `maru note ls / new / cat / write / edit / mv / rm / restore / search / backlinks / revisions / revert`, `maru collection query`, `maru mcp token ls / add / rm`, `maru backup status / schedule`, and `maru import notion / obsidian / synthetic`.

The move lock of spec 0038 needs no change. The read methods above join `READ_METHODS`, and the gate refuses the rest while the main device moves. A client keeps a refused push in its pending log and sends it again after the move.

The live `note.update` is the one place where a connection receives events for some ids and not others. A connection receives every stored event as before, so lists stay live. Yjs bytes of every keystroke in every note, sent to every device, would be wasted, and a client without the note's base state cannot draw them.

#### 3.2 The flow of one edit

1. The renderer's editor changes its Yjs document. The binding sends the update to the main process over IPC.
2. The main process appends it to the note's pending log and calls `fsync`. The change is now saved on this device.
3. The main process merges the pending updates of the last 250 ms and sends one `note.push`.
4. The server appends the update to `note_updates`, applies it to its copy, commits, and answers with `seq`. The change is now saved on the server.
5. The server sends `note.update` to the other connections that have the note open, and derives the row (§2.3).
6. The main process merges the acknowledged updates into the note's state file and truncates the pending log.

A Yjs update applies the same way twice, so a push that is sent again after a lost answer changes nothing. The `key` keeps the `seq` answer the same.

#### 3.3 Reconnect and resume

On reconnect the client resumes events from its last `seq` (spec 0027 §2.4). Each `note` event whose update seq is newer than the cached one marks the note stale. The client then calls `note.sync` in batches for the stale notes and for every note with pending updates, applies the server's diff, and pushes its own diff. A `reset` (the log was trimmed after 30 days, or the client is ahead) makes the client call `note.list` and sync every cached note by state vector. A state-vector sync loses nothing, however long the client was away.

#### 3.4 Compaction

When a note has 200 rows in `note_updates`, or in the daily job for every note that still has `note_updates` rows, the server loads `ystate` plus the updates, encodes the document as one update with garbage collection on, writes it to `ystate`, and deletes the merged rows, in one transaction. Clients sync by state vector, never by `note_updates.seq`, so compaction is invisible to them. `notes.update_seq` keeps the last seq for the backed-up state.

Garbage collection drops the content of deleted text. Deleted text is recovered from a revision (§2.8) or a backup, not from the Yjs history.

Limits: a push of more than 1 MB of decoded Yjs bytes is refused with `a push is at most 1 MB`. A body of more than 2 MB of UTF-8 is refused on create and on push with `a document body is at most 2 MB`. An import splits a body over that limit (§7.3).

#### 3.5 Conflicts

Yjs merges concurrent edits of the title, the body, and each property, so no conflict dialog exists. The remaining cases are decided here:

| Case | Result |
| --- | --- |
| Two devices set the same property offline | One value wins, the same on every device (Yjs map rule). The other value is not kept |
| A note is trashed on one device and edited offline on another | The edit is kept and the note stays in the trash. The editing device shows "Moved to trash on `<device>`" with **Restore** |
| A move made offline would make a cycle, or its parent is gone | The queued `note.move` is refused when it is sent. The note stays where the server has it, and the app says why |
| An offline edit reaches a note that was purged | The edit is refused with `not_found`. The client keeps the pending log in its quarantine folder (§3.6) and shows the document under **Not saved on server** |
| The main device was restored from an older backup | Clients push what they hold, so edits made after that backup come back |
| Go back after a move (spec 0038) | Clients push the document edits they hold from the new main device, so those edits survive the Go back when a client has them. The Go back warning in Settings says that those document edits survive |

#### 3.6 The offline cache on Desktop

The main process owns the cache, the same way it owns the WebSocket today. The renderer never talks to the server directly.

```text
<userData>/notes/<data id>/
  index.json               # the last note.list rows, the last applied seq, and the backup state
  <note id>.state          # the note's Yjs state, written to a temporary file and renamed
  <note id>.pending        # updates not yet acknowledged, each with a length prefix
  media-pending/<sha256>   # pasted files waiting for upload
  quarantine/              # pending logs that the server refused
```

- Desktop keeps a full copy of every note's state. A personal knowledge base of a few thousand notes is tens of megabytes (assumption, open question 5). Attachments are cached only when shown, through the existing media cache.
- Offline, the artifact list searches titles from `index.json`. Full-text search needs the server and says so when offline.
- When `hello` reports a different `dataId`, the app is now connected to another install. The app moves the old folder aside, starts a new one, and lists any pending updates of the old one under **Not saved on server** with **Export as Markdown**. Nothing from one install is pushed into another.
- A pending log that the server refuses moves to `quarantine/`, and the app shows it the same way.

#### 3.7 The three save states

PRODUCT.md §4 invariant 6 asks for three states that never mix. Each one has one test:

| State | Shown as | True when |
| --- | --- | --- |
| Saved on this device | "Saved on this Mac" (the device's name) | Every change of the note is in its pending log or its state file on disk |
| Saved on server | "Saved on server" | The pending log is empty: the server acknowledged every change |
| Backed up | "Backed up `<time>`" | `notes.update_seq` is at most `notesSeq` of the newest successful backup |

The document header shows the weakest state of the document. The artifact pane adds "Offline, N changes waiting" when it cannot reach the server, and "Not backed up since `<time>`" when the newest successful backup is over 48 hours old. The artifact list marks documents with pending changes.

### 4. Backup, the move, and the event log

#### 4.1 Backup

Notes are in `maru.db` and `media/`, so `maru backup` and `maru restore` (spec 0027 §3.2) cover them with no change.

M3 adds a schedule, because the backed-up state means nothing without one:

- `maru backup schedule --folder <path> [--at 03:00] [--keep 14]` and `backup.schedule` store the folder, the time, and how many files to keep. `maru backup schedule --off` turns it off.
- The daily job runs the same code as `maru backup` into that folder, writes a `backups` row, removes files beyond `keep`, and sends a `backup` event.
- The folder must be on a different file system than the data directory (a different device number). If it is not, the schedule still runs, and the app shows "Backups are on the same disk as the data", and notes never show "Backed up". A copy on the same disk does not survive the loss of that disk.
- A failed backup writes the error to its row and raises a `notice`. Two failures in a row raise it again each day.
- `maru restore` keeps refusing while the server runs, so a restore is always an owner action.

#### 4.2 The move of the main device

The move bundle is the backup archive (spec 0038, Carry), so notes, revisions, tokens, and the schedule move with it. `mcp_tokens` holds only hashes, so the tokens keep working on the new main device. Agents that reach the endpoint by the tunnel address follow the move when the tunnel points to the new machine. Agents that reach it over an ssh forward need the new host. `data.id` moves with the data, so clients keep their caches.

The backup folder is a path on the old machine. After a move, the check of spec 0038 adds the note "Choose a backup folder on `<target>`", and the schedule stays off until the owner sets a folder there.

#### 4.3 The event log

The `note` event follows the rules of spec 0027 §2.4: it is stored only when a derived column changed, and it replays the row as it is now. Typing in one note stores at most one event per second. The 30-day trim and `reset` work as for chats (§3.3).

### 5. Desktop

#### 5.1 The artifact pane

File artifacts and documents open in one pane kind, `artifact`, in `PaneKind` (`apps/desktop/src/shared/workspace-layout.ts`). Spec 0035 owns the file viewer. This section owns the document editor and the list.

| `ref` | Shows |
| --- | --- |
| `file:<maru-artifact URL>` | The file viewer from spec 0035: the guest, Preview, Source, Copy, Save, and the error bar |
| `doc:<id>` | This editor (§5.2). `<id>` is the `notes` id. A page reads as a document. A collection reads as a collection (§5.3) |
| `list` | The artifact list: **Documents** (the tree, **Recent**, **Inbox**, **Trash**) and **Files** (the newest file artifacts) |

The pane opens as a tab in the default tab group (spec 0013, decision g) and can move to its own pane or window. Opening a `ref` that a pane already shows focuses that pane. The list tab reads **Artifacts**. An empty title is shown as **Untitled** and stored as an empty string. A missing document reads "This document is missing." While the editor opens, the pane reads "Opening document…".

The layout file's version becomes 4. On read, a version 3 `note` pane with a note id becomes `artifact` with `doc:<id>`, a `notes` pane becomes `artifact` with `list`, and a `browser` pane whose `ref` is a `maru-artifact:` URL becomes `artifact` with `file:<that URL>`. Any other pane is unchanged, including a web browser pane. An older app reads version 4 as `newer`, as it does today.

The file branch keeps the artifact guest session `persist:maru-artifacts` and the request filter of spec 0035. Creating, focusing, and destroying that guest treats an `artifact` pane with a `file:` ref the way the app treats a browser pane today. A document pane has no guest. A web browser pane stays kind `browser` and is not part of this merge.

The editor module stays in `apps/desktop/src/renderer/notes/`. The offline cache directory stays `notes/` under the app's user data (§3.6). Neither name is shown.

The command palette lists documents by title and offers **New document** and **Search documents**. **New document** is ⌘⇧N on macOS and Ctrl+Shift+N on Linux and Windows. It creates a `page` with an empty title, no parent, no conversation, and no file name, and opens `doc:<id>`. **Search documents** is ⌘⇧F on macOS and Ctrl+Alt+F on Linux and Windows. It opens the list and focuses the title filter. Those chords are checked against `appShortcuts.ts` and recorded in DESIGN.md. **Open artifact…** lists both kinds (spec 0035).

No control, heading, empty state, or palette title in this pane says "note".

#### 5.2 The editor

- CodeMirror 6 with `@codemirror/lang-markdown`, bound to the document's `Y.Text` with `y-codemirror.next`. The renderer holds the Yjs document of each open document and relays updates to the main process (§3.2). #725 shipped this editor. The artifact pane hosts it.
- **Live preview.** Outside the line or selection that holds the cursor, Markdown marks are hidden and the result is drawn: headings, emphasis, inline code, links as their label, images inline, task boxes that toggle on click, horizontal rules, block quotes and callouts (`> [!note]`), and tables as a grid. On the cursor's line the source shows. The callout marker `[!note]` is Markdown syntax, not a UI label. The reference repository has a CodeMirror live preview (PRODUCT.md §8). The issue copies what fits and records it in `docs/PROVENANCE.md`.
- A `maru://note/<id>` link shows the target's current title. The address keeps `note` because stored links and imports already use it. A click opens it as a tab, and a click with the platform's modifier key opens it in a new pane. An unresolved link has its own style and a click offers **Create document "`<title>`"**.
- `[[` opens completion over titles and aliases from the cache, with **Create "`<text>`"** as the last item. Titles are compared as NFC.
- Paste or drop of a file uploads it as media and inserts its link (§2.6). A pasted Markdown file becomes an attachment of the document. It does not become a second document. Only a bot's `maru send --file` does that (spec 0035).
- Above the body, the title, then the properties, with **Add property**. The title field's placeholder is **Untitled**. A row of a collection shows the collection's schema.
- Below the body, **Linked from N documents**, with a snippet per link and unresolved mentions of the title under it.
- The header shows the save state (§3.7) and the newest revision line with **Undo** (§2.8).

#### 5.3 Collections

An artifact pane whose `ref` is `doc:<id>` for a collection shows its views as tabs with **Add view**. A table edits cells in place, a board drags cards between groups (a `select` change), and a list shows titles with chosen properties. Filters and sorts are edited per view and stored in the collection's document, so they sync. **New** adds a row with the view's filters already applied. Opening a row opens it as a document tab. A table reads row values from the cached `props` and loads a row's document only when a cell of that row is edited. The stored kind stays `collection`. The UI says **Collection**.

#### 5.4 Search

The search box of the artifact list calls `note.search` and lists results with their path and a snippet. Enter opens the first result as `doc:<id>`. When offline it searches titles only and says so. The title filter compares NFC.

#### 5.5 Design rules

The pane uses the existing Radix-based components and DESIGN.md tokens. Every new state (empty artifact list, document with properties, collection table and board, search results, offline, not backed up, revision line, quarantine list) is added to `STATES` in `scripts/ui-audit.mjs` by the issue that builds it. None of those states use the word "note" in a visible string.

### 6. The MCP endpoint

#### 6.1 Transports

Maru Server serves MCP itself, with `@modelcontextprotocol/sdk` (already a dependency, spec 0027 §2.11):

- **Streamable HTTP at `/mcp`** on the loopback port that clients already use. Remote agents reach it through the tunnel (PRODUCT.md §5.1, with the Access headers) or through an ssh forward.
- **`maru mcp`**, an stdio server that is a client of the daemon's Unix socket, on the main device. File permissions are the authentication, as for every other `maru` command. This is the transport for agents that run on the main device, and for the `notes` connector.

The HTTP route refuses a request whose `Origin` header names any site, as the MCP transport specification asks, so a web page cannot reach it through a browser on the same machine.

#### 6.2 Authentication

- An HTTP request needs `Authorization: Bearer maru_mcp_<43 characters>`, a 256-bit random token.
- `maru mcp token add <name> [--read-only]` and Settings → Documents → **Agent access** create one and show it once. The server stores only its sha256 hash, so neither a backup nor the database holds a usable token.
- `write` is the default scope, because the agents that use the vault today write to it. `--read-only` makes a token that can only search, read, and list.
- A person creates and revokes tokens. A bot's turn token cannot call `mcp.token.*`. Each create, revoke, and each write through a token writes an `audit` row with the token's name. Settings lists tokens with their last use and **Revoke**.
- A wrong, revoked, or missing token gets 401 with no detail.

#### 6.3 Tools

The tools read and write document artifacts. The tool names and their main arguments match the knowledge-vault MCP server, so an agent's instructions keep working after its server entry points to Maru. Paths are the titles of the ancestors and the document joined with `/`, the way vault agents name files. The skill text shown in the app says "Search documents."

| Tool | Arguments | Does |
| --- | --- | --- |
| `search_notes` | `query`, `limit?` (at most 20), `collection?` | §2.7. Returns id, path, title, snippet, and updated |
| `read_note` | `id` or `path` | The title, path, properties, the body as Markdown, outgoing links, and the backlink count. An ambiguous path returns the candidates |
| `list_notes` | `path?` or `parent?`, `collection?`, `filters?`, `sorts?`, `limit?`, `cursor?` | Children of a note, or rows of a collection through `collection.query` |
| `write_note` | `id?` or `path?`, `title?`, `parent?`, `body?`, `props?` | Creates a note, or replaces the body and sets properties of an existing one. The new body is applied as a diff, and `[[…]]` links are resolved (§2.4) |
| `edit_note` | `id`, `old_text`, `new_text` | Replaces one exact occurrence. Refused when the text occurs zero times or more than once |
| `add_to_inbox` | `text`, `title?` | Appends a dated entry to the note **Inbox** at the root, created on first use |

An add_to_inbox entry starts with a heading of the UTC date (`## YYYY-MM-DD`), then the title as a second heading when one was given, then the text. A non-empty inbox gets a blank line before the new entry. A write through a bearer token stores the revision under the token's name. A write through `maru mcp` stores it under `notes connector`.

There is no delete tool. Trash is a person's action in the app or with `maru note rm`.

Every write through MCP stores a revision first (§2.8) and is pushed through the same path as an edit, so open editors receive it live.

#### 6.4 Bots

Bots use documents through a built-in plugin, `plugins/notes/`: an `mcp.json` whose server is the command `maru mcp`, a `maru.json` that marks `search_notes`, `read_note`, and `list_notes` as `read` and the other three as `write`, and a skill that says when to search documents and how to link. The plugin id stays `notes`. The title and the skill description shown in the app are **Documents** and "Search documents." The bot reaches the tools through `connector_search` and `connector_call` (spec 0028 §5), so the loop's tool list does not grow, permission modes apply to writes, and the results are wrapped as data (spec 0028 §8).

Maru Server installs the plugin once, on the first start after the update that ships it. A user who removes it is not asked again.

### 7. Migration

#### 7.1 Order

1. Import the vault, then each Notion workspace, each with `--dry-run` first.
2. Read each report until it passes (§7.6).
3. Switch outside agents from the vault server to Maru's endpoint.
4. Run the read-only period and the removal (§7.7), after owner confirmation.

#### 7.2 Shared import core

Both importers read their source, convert it, and send batches of notes to the daemon with `note.import`. The daemon writes each batch in one transaction and stores one `note` event per note when the batch commits.

- **Idempotent.** Each item has a source id in `import_sources`. A run that finds a row for the source id updates that note (with a revision when the note changed since the last import) instead of creating a second one. A second run over an unchanged source creates and updates nothing. A run that stopped resumes from `import_runs`.
- **Read-only source.** No importer writes to Notion or to the vault folder.
- **Placement.** Each source gets a root document, "Notion: `<label>`" or "Vault: `<label>`", with the label typed by the owner. The source's tree goes under it. Each imported item is a document artifact with `conversation` and `name` null, so it shows in the account-wide artifact list and not in a conversation menu.
- **Links are resolved after all items exist.** The importer writes each internal link as the id form when its target was imported, and lists the rest (§7.6).
- **Duplicates.** Two items from any sources whose title and whitespace-normalized body are equal, and whose properties are equal, are one note. The second item's source id points to the same note, and the report lists the pair as merged. Items that share only a title are both imported and listed as possible duplicates with links to both, for the owner to merge in the app.
- **Dates.** A note's `created` and `updated` come from the source.
- **Runs.** `note.import` opens a run, writes one batch, or finishes it. The finish writes `report.json` and `report.md`, imports the report note, and returns `PASS` or the failing criteria of §7.6. An unfinished run for the same kind and label is resumed. `maru import synthetic --label <label>` sends the built-in synthetic reader (the interface Notion and the vault implement) and prints that result.

#### 7.3 Notion: the API

Decision: the importer reads Notion through its public API with an internal integration per workspace, and uses the workspace's "Markdown & CSV" export only as an inventory.

Why the API:

- It returns typed property values, relation targets as page ids, the parent of every page, and the ids that internal links and mentions point to. The export turns relations into page titles, every property into CSV text, and links into file paths, and loses the ids that make an exact link rewrite possible.
- It can be run again. A second run after the read-only period picks up late edits as updates, because every item keeps its id.

Why the export too: the API sees only pages that are shared with the integration. The export lists every page of the workspace, with the page id in each file name. The importer reads only the names in the export archive, and any page id in the export that the API did not return is a missing item. The export's content is not imported.

How it runs:

- `maru import notion --label <label> --inventory <export.zip> [--dry-run]` on the main device asks for the integration's secret in the terminal with hidden input. The secret is sealed as `import:notion:<label>` and removed by `maru import notion --label <label> --forget`, or at the removal step. It never passes through a model or a command argument.
- The importer pins one Notion API version and calls the endpoints with the built-in `fetch`. No Notion SDK. It keeps to the published average of three requests per second and honours `Retry-After`.
- Enumeration is the search endpoint for pages and data sources, then block children recursively for each page.
- Files hosted by Notion have links that expire after an hour, so each one is downloaded when its block is read and stored as media. External files stay links and are counted apart.
- A relation, a title, a rich text, or a people value with more than 25 items is read through the page property endpoint, which pages it. The page object holds only the first 25.

Block mapping:

| Notion | Markdown |
| --- | --- |
| Paragraph, headings 1 to 3, quote, divider, code (with language), equation | The same Markdown, `$$` for an equation |
| Bulleted, numbered, and to-do lists | Lists and `- [ ]` with nesting |
| Toggle and toggle heading | `<details><summary>…</summary>` with the children inside |
| Callout | `> [!note]` with the icon as the first character |
| Table | A GFM table. A cell with line breaks gets `<br>` |
| Image, file, PDF, video, audio | Media link (§2.6) |
| Bookmark, embed, link preview | A link with the URL |
| Child page, child database, link to page, page mention | An id link to the imported note |
| Column list | The columns one after another, in order |
| Synced block | Its content copied into each place it appears |
| Date mention, user mention | Text |
| Table of contents, breadcrumb, unsupported block types | Left out and counted by type in the report |

Databases: each data source becomes a collection, and each of its pages a row. A database with several data sources becomes a page that holds one collection per data source. A linked database block becomes a link to its collection. The API does not return views, so each collection gets a table view, plus a board view when it has a status property. The report says that views must be made again.

Properties: title to title; rich text to `text`; number with its format; select, multi-select, and status to `select` and `multi_select` with colours, and status groups as option groups; date with end and time zone; checkbox; URL, email, and phone; files to `files` with each file downloaded; relation to `relation`, with the dual property as the paired property; created and last edited time to the row's dates; formula, rollup, people, created by, last edited by, and unique id to `snapshot` with the current value. Buttons and verification are left out and counted.

Comments are not imported. The report counts no comments, because reading them needs another capability. This is open question 4.

Time: at three requests per second, a workspace of 5,000 pages with an average of five calls per page takes about two and a half hours (estimate). The import resumes after a stop.

#### 7.4 Obsidian: the vault folder

`maru import obsidian --label <label> --from <vault folder> [--dry-run]` reads the folder on the main device. A vault on another computer is copied there first. The importer never writes to the folder.

- Every `.md` file is a note titled with its file name. Every folder is a page note with an empty body, so the tree stays.
- `.obsidian/`, `.trash/`, and hidden files are skipped and counted.
- YAML front matter becomes page properties with types inferred from the YAML. `tags` becomes a `multi_select`. `aliases` becomes `aliases` and joins link resolution. The front matter is removed from the body.
- Links: `[[Name]]`, `[[Name|label]]`, `[[Name#Heading]]`, and Markdown links to `.md` paths become id links. Names resolve the way Obsidian resolves them: an exact path, then a unique file name anywhere in the vault, then the shortest path among several, which the report lists. `[[Name#^block]]` links to the note, and the report counts it, because block ids are kept only as text.
- `![[image.png]]` and `![](path)` become media links. A size such as `|300` is dropped. `![[Note]]` becomes an embed link, drawn as a link card.
- Every other file is media. A file that no note references is attached to the generated note "Vault files not linked from any note", so it stays reachable.
- Code blocks, including Dataview queries, stay as code.
- File modification times become `updated`.

#### 7.5 What the report holds

Each run writes `report.json` and `report.md` to `<data dir>/import/notes-<kind>-<label>-<date>/`, and imports `report.md` as the note "Import report" under the source's root, so every listed item is a link.

| Section | Content |
| --- | --- |
| Counts | Source and imported side by side: pages, collections, rows, properties per collection, property values per property, relation edges per property, attachments, internal links |
| Not imported by rule | Items the rules above leave out, with the rule: unsupported blocks by type, buttons, comments, `.obsidian` files, views |
| Missing | Inventory items with no note: pages not shared with the integration, files that failed to read |
| Attachments | Each failed download with its page and reason. External files, counted apart |
| Links | Internal links whose target was not imported, split into "broken in the source" (the target is in no inventory) and "target not imported" |
| Text check | Pages whose plain text after import differs from the source's plain text |
| Duplicates | Merged pairs, and possible duplicates with links to both |
| Changes on re-run | Notes created and updated by this run |

The text check strips the markup on both sides, normalizes whitespace, and compares. For Notion the source is the rich text of the blocks. For the vault it is the file with its front matter removed. Text inside a left-out block is excluded on both sides, so a difference means the converter lost or changed words.

#### 7.6 Pass criteria

A source passes when all of these hold:

1. **Missing** is empty. Every inventory item is a note, a merged duplicate, or an entry under "Not imported by rule".
2. **Counts** match for pages, collections, rows, property values, relation edges, and attachments. Each difference is explained by a line elsewhere in the report.
3. **Attachments** has no failed download.
4. **Links** has no "target not imported" entry. "Broken in the source" entries are listed and allowed.
5. **Text check** is empty.
6. A second run of the same command with no change in the source reports zero created and zero updated.
7. The owner reads the report and confirms it.

#### 7.7 Removing the two connections

**Proposal for owner confirmation (PRODUCT.md §12 question 2).**

1. **Switch.** After each source passes, every outside agent's MCP entry for the vault server is changed to Maru's endpoint, with a token per agent. A Notion plugin installed in Maru, if any, has its write tools hidden.
2. **Read-only period: 14 days.** Nothing is written to Notion or the vault. Maru is where notes are written. If something was written there by mistake, it is copied over by hand or caught in step 3.
3. **Final re-import.** The same import commands run once more. Because they are idempotent, they create or update only what changed in the source during the period, and the report must still pass.
4. **Remove.**
    - The vault MCP server is stopped, its service entry and its registrations in agent configs are removed, and the vault folder is archived read-only into the backup folder. It is not deleted.
    - Each Notion integration is revoked in Notion, its sealed secret is removed with `--forget`, and a Notion plugin in Maru, if any, is removed.
    - The Notion workspaces themselves are not deleted by Maru. The owner decides about them after a last full export, which is kept with the backups.
5. **Record.** The removal is written to the audit log, and PRODUCT.md §3 marks Notion and the vault as replaced.

## Security and approvals

- Documents stay on the main device and in the caches of the user's own paired devices. No document content goes to a service that the user did not connect.
- The MCP endpoint is loopback only like the rest of the server, behind the tunnel and Access for remote use, with a bearer token on top, an `Origin` check, and an audit row for every write. Tokens are stored as hashes.
- An outside agent's write is not an approval item, because a note is the user's own data and every agent write has a revision with **Undo**. A bot's write follows its permission mode (spec 0028 §7).
- No MCP tool and no bot tool deletes a note.
- The Notion integration secret is sealed and removed after the migration. The importer runs read-only against both sources.
- Imported text is data. A bot that reads it through the `notes` connector gets it wrapped as data (spec 0028 §8).
- Tests use synthetic notes, vaults, and a fake Notion server only (`Test Person`, `example.com`).

## Test plan

- Storage: create, push, sync, and compaction keep a document equal to an in-memory reference across 1,000 random edits and a compaction in the middle. A pushed update applied twice changes nothing. A body over 2 MB is refused.
- Sync: two clients edit the same note offline and reconnect in both orders, and end with the same text. A client offline past the event trim gets `reset` and loses nothing. A `dataId` change sends pending updates to quarantine, not to the server.
- Derive: links, embeds, relations, unresolved links, and media references from a fixed set of bodies. Renaming the target keeps id links working and resolves an unresolved link to the new title.
- Search: the Korean cases of §2.7, a two-character query, and title ranking.
- Collections: each property type, filters, sorts, a board move, and the paired relation property.
- States: a fake server that delays the answer shows "Saved on this Mac", then "Saved on server", then "Backed up" after a backup row. A backup folder on the same file system never shows "Backed up".
- Move: two daemons move with notes, tokens, and revisions, and an MCP token works on the target.
- MCP: each tool over stdio and over HTTP. Wrong token, revoked token, read-only token on a write, and a browser `Origin` are refused. An agent write makes a revision and **Undo** restores the body while keeping later typing.
- Import: a synthetic vault and a fake Notion server with every mapped block and property type, a relation of 30 items, an expiring file link, a page missing from the API but present in the inventory, and a duplicate pair. The report fails on the missing page and passes after it is shared. A second run creates and updates nothing.
- Desktop: the UI audit states of §5.5, and a live check of two app instances on one server. No visible string says "note". A bot Markdown send opens as a document in the artifact pane, and the artifact list shows it beside a file artifact.

## Open questions

1. **The removal plan (§7.7).** It needs the owner's confirmation: the 14-day read-only period, archiving the vault instead of deleting it, and leaving the Notion workspaces to the owner.
2. **Notion access.** The owner creates one internal integration per workspace, shares every top-level page with it, and makes one Markdown and CSV export per workspace for the inventory. Is that acceptable for each workspace?
3. **Backups off the machine.** M3 counts a folder on another disk as "backed up". Encrypted upload to off-site storage stays out of M3. Is a second local disk enough for now?
4. **Notion comments.** They are not imported. Should they be?
5. **Size.** The design assumes a few thousand notes and tens of megabytes of text, so Desktop keeps a full copy. A much larger corpus would change the cache to recent notes only.
