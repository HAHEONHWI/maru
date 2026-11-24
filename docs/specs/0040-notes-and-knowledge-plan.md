# 0040 plan. Notes and knowledge, and the migration

- Status: draft (task list for review)
- Issue: none (docs PR)
- Related: spec [0040](0040-notes-and-knowledge.md) (the design; section numbers below point there), ADR [0016](../adr/0016-notes-in-maru-server.md)

## Goal

Sixteen issues that build spec 0040, in dependency order. Each one is one agent run of about 90 minutes, one branch, and one pull request. Nothing here is implemented yet.

## Order and dependencies

| # | Title | Side | Depends on |
| --- | --- | --- | --- |
| 1 | `feat(server): store notes as Yjs documents and sync them` | server, protocol | none |
| 2 | `feat(server): derive links, attachments, and search for notes` | server, protocol | 1 |
| 3 | `feat(server): add collections with typed properties and views` | server, protocol | 1 |
| 4 | `feat(server): move, trash, and revert notes` | server, protocol | 1 |
| 5 | `feat(server): schedule backups and report the backed-up state` | server, protocol | 1 |
| 6 | `feat(desktop): keep an offline cache of notes and sync it` | desktop | 1 |
| 7 | `feat(desktop): open notes in panes with the CodeMirror editor` | desktop | 4, 6 |
| 8 | `feat(desktop): draw Markdown as a live preview in the note editor` | desktop | 7 |
| 9 | `feat(desktop): link, find backlinks, and search notes` | desktop | 2, 7 |
| 10 | `feat(desktop): show collections as tables, boards, and lists` | desktop | 3, 7 |
| 11 | `feat(desktop): show the save states and agent edits of a note` | desktop | 4, 5, 7 |
| 12 | `feat(server): serve notes over MCP with agent tokens` | server, protocol, plugins | 2, 3, 4 |
| 13 | `feat(server): import notes in batches with the missing-items report` | server, protocol | 2, 3, 4 |
| 14 | `feat(server): import an Obsidian vault` | server | 13 |
| 15 | `feat(server): import Notion pages, blocks, and files through the API` | server | 13 |
| 16 | `feat(server): import Notion databases and check the export inventory` | server | 15 |

Parallel work:

- After issue 1: issues 2, 3, 4, 5, and 6 can run at the same time. Issues 2 and 3 both call into the derive step of issue 1. Issue 1 leaves one function per derived part, so they touch different files.
- After issue 7: issues 8, 9, 10, and 11 can run at the same time. They add separate CodeMirror extensions and separate pane parts.
- Issue 12 and issue 13 can run at the same time. Issues 14 and 15 can run at the same time after issue 13.
- Desktop issues need no server issue after issue 1 to start, because they run against the fake server. Their live checks need the server issues they depend on.

The migration of the owner's own data and the removal of the two connections (spec 0040 §7.7) are owner actions after issues 12 to 16, not issues in this plan.

## Rules for every issue

- Follow AGENTS.md: run `npm run check` and report the command and the result in the pull request.
- Tests use synthetic notes, vaults, and a fake Notion server only (`Test Person`, `example.com`). No test reads a real vault or calls the real Notion API.
- An issue that adds a dependency updates `THIRD_PARTY_NOTICES.md` with `npm run notices` in the same pull request.
- An issue that changes a contract updates spec 0040 in the same pull request.
- A server issue changes nothing under `apps/desktop`. A desktop issue changes nothing under `apps/server`.
- A desktop issue adds its new states to `STATES` in `scripts/ui-audit.mjs`, runs `npm run ui:audit`, and updates DESIGN.md.
- Each new protocol method gets its `maru` command in the same issue, except the four transport methods of spec 0040 §3.1.

## 1. feat(server): store notes as Yjs documents and sync them

**Problem.** Maru Server has no place for notes. Clients cannot create, edit, or sync a note, and nothing stores the Yjs updates that offline editing needs.

**Proposal.** The storage and sync core of spec 0040 §2.1, §2.2, §2.3 (title, body, and props only), §3.1 to §3.4.

- One migration creates every table of §2.2 (`notes`, `note_updates`, `note_links`, `note_media`, `note_revisions`, `notes_fts`, `backups`, `mcp_tokens`, `import_runs`), adds `notion` and `obsidian` to `import_sources`, and creates `data.id`. Later issues fill the tables and create none.
- `apps/server/src/notes/`: the store, the document cache (64 documents, 10 idle minutes), push, sync, compaction at 200 updates and in the daily job, and the derive step with one function per derived part. This issue fills `title`, `body`, and `props`.
- Methods `note.list`, `note.create`, `note.sync`, `note.push`, `note.open`, `note.close`. Events `note` and `note.update`. `hello` returns `dataId`.
- The four transport methods join `hello` in the settings-parity exceptions. The read methods join `READ_METHODS`.
- `maru note ls / new / cat / write`, with `write` applying a whole body as a diff.
- Adds `yjs`.

**Acceptance criteria.**

- [ ] 1,000 random edits from two simulated clients, with a compaction in the middle, end with both clients and the server holding the same text.
- [ ] A push applied twice changes nothing, and the same `key` returns the same `seq`.
- [ ] `note.update` reaches a connection that opened the note and not one that did not. Every connection receives the stored `note` event.
- [ ] Typing that pushes every 250 ms for 10 seconds stores at most 11 `note` events.
- [ ] A body over 2 MB and a push over 1 MB are refused with the reason.
- [ ] While a move of the main device is locked, `note.push` is refused and `note.sync` answers.
- [ ] Live check: against a daemon in a temporary `MARU_HOME`, `maru note new` then `maru note write` from one shell while a second WebSocket client has the note open. Pass when the second client's copy equals `maru note cat` within 5 seconds.

**Files likely touched.** `apps/server/src/db/schema.ts`, new `apps/server/src/notes/` (store, docs, sync, compact, derive), `apps/server/src/daemon/websocket.ts`, `apps/server/src/daily/daily.ts`, new `apps/server/src/cli/note.ts`, `packages/protocol/src/methods.ts`, `packages/protocol/src/events.ts`, `packages/protocol/src/model.ts`, `packages/protocol/src/read-methods.ts`, `packages/protocol/src/settings-parity.ts`, `apps/server/package.json`, `THIRD_PARTY_NOTICES.md`.

**Depends on.** None.

## 2. feat(server): derive links, attachments, and search for notes

**Problem.** A note's body is stored but nothing knows what it links to, which media it holds, or how to find it.

**Proposal.** Spec 0040 §2.3 (links and search parts), §2.4, §2.6, §2.7.

- Parse the body with `@lezer/markdown`. Fill `note_links` (link, embed, unresolved) and `note_media`.
- The daily media cleanup counts `note_media` rows as references.
- `notes_fts` with the `trigram` tokenizer, and `note.search` with the scan for words shorter than three characters and the ranking of §2.7.
- `note.backlinks` with snippets.
- The `[[…]]` resolver that `maru note write` and later MCP writes call before they apply a body.
- `maru note search` and `maru note backlinks`.
- Adds `@lezer/markdown`.

**Acceptance criteria.**

- [ ] A fixed set of bodies yields the expected links, embeds, unresolved links, and media references.
- [ ] Renaming a note keeps id links to it, and an unresolved `[[New title]]` resolves when a note gets that title.
- [ ] The three Korean cases of §2.7 and a two-character query each find their note.
- [ ] Media referenced only by a note survives the daily cleanup.
- [ ] Live check: with 2,000 synthetic notes in a temporary daemon, `maru note search` for a three-character word and a two-character word. Pass when both return the right note and the command reports its time, each under 200 ms.

**Files likely touched.** new `apps/server/src/notes/links.ts`, new `apps/server/src/notes/search.ts`, `apps/server/src/notes/derive.ts`, `apps/server/src/daily/retention.ts`, `apps/server/src/media/store.ts`, `apps/server/src/cli/note.ts`, `packages/protocol/src/methods.ts`, `apps/server/package.json`, `THIRD_PARTY_NOTICES.md`.

**Depends on.** Issue 1.

## 3. feat(server): add collections with typed properties and views

**Problem.** Notion databases have nowhere to go. A note has properties but no schema, no relation, and no view.

**Proposal.** Spec 0040 §2.5.

- Derive `schema` and `views` from a collection's document, and check each row's `props` against its collection's schema when deriving (a wrong value is shown as invalid, not dropped).
- Relation edges as `note_links` rows of kind `relation`, and the paired property read in reverse.
- `collection.query` with filters, sorts, limit, and cursor over `json_extract`.
- `maru collection query`.

**Acceptance criteria.**

- [ ] Each property type of the table in §2.5 stores, derives, filters, and sorts.
- [ ] A relation set on one collection shows on the paired property of the other, and removing it removes both.
- [ ] A `snapshot` value is returned read-only with its origin.
- [ ] A query over 3,000 rows with two filters and a sort returns in under 200 ms in a test.
- [ ] Live check: create a collection, three rows, and a board view with `maru note` and `maru collection query` in a temporary daemon. Pass when the query grouped by the board's property returns the rows in the right groups.

**Files likely touched.** new `apps/server/src/notes/collections.ts`, `apps/server/src/notes/derive.ts`, `apps/server/src/cli/collection.ts`, `packages/protocol/src/methods.ts`, `packages/protocol/src/model.ts`.

**Depends on.** Issue 1.

## 4. feat(server): move, trash, and revert notes

**Problem.** Notes cannot be nested, moved, deleted safely, or restored after a bad write.

**Proposal.** Spec 0040 §2.2 (trash), §2.8, §3.5.

- `note.move` with the cycle and collection checks, `note.trash` and `note.restore` for a subtree, and the 30-day purge in the daily job.
- `note_revisions`: the store function that later writers call before an agent, bot, or import write, `note.revisions`, `note.revert` as a diff, and the 30-day trim.
- `maru note mv / rm / restore / revisions / revert`.

**Acceptance criteria.**

- [ ] A move into its own subtree, and a row moved out of its collection, are refused with `conflict`.
- [ ] Trash and restore take the subtree. The purge after 30 days removes updates, links, revisions, and media references.
- [ ] A revert keeps typing that came after the reverted write and outside its range.
- [ ] An edit pushed to a trashed note is kept and the note stays in the trash. A push to a purged note answers `not_found`.
- [ ] Live check: in a temporary daemon, write a note, store a revision with `maru note write`, type more with a second client, and run `maru note revert`. Pass when `maru note cat` shows the old text plus the later typing.

**Files likely touched.** new `apps/server/src/notes/tree.ts`, new `apps/server/src/notes/revisions.ts`, `apps/server/src/daily/retention.ts`, `apps/server/src/cli/note.ts`, `packages/protocol/src/methods.ts`.

**Depends on.** Issue 1.

## 5. feat(server): schedule backups and report the backed-up state

**Problem.** `maru backup` runs only by hand, so "Backed up" can never be shown truthfully.

**Proposal.** Spec 0040 §4.1 and the backup note of §4.2.

- `backup.schedule` and `backup.status`, `maru backup schedule` and `maru backup status`.
- The daily run into the folder, the `backups` row with `notes seq`, the `keep` limit, the `backup` event, and a `notice` on failure.
- The same-file-system check, which marks the schedule so that no note shows "Backed up".
- The move check of spec 0038 adds the backup-folder note, and the target's schedule is off after a move.

**Acceptance criteria.**

- [ ] A scheduled run writes an archive that `maru restore` accepts, and a `backups` row whose `notes seq` is the highest `note_updates.seq` in the copy.
- [ ] Only `keep` archives remain.
- [ ] A folder on the data directory's file system is flagged, and `backup.status` says so.
- [ ] A failing folder writes the error and raises one `notice`.
- [ ] Live check: in a temporary daemon with a folder on a second temporary file system (a tmpfs mount, or a test that fakes the device number), run `maru backup schedule --at` one minute ahead. Pass when `maru backup status` shows the run and its notes seq.

**Files likely touched.** `apps/server/src/backup/backup.ts`, new `apps/server/src/backup/schedule.ts`, `apps/server/src/daily/daily.ts`, `apps/server/src/primary/check.ts`, `apps/server/src/cli/run.ts`, `packages/protocol/src/methods.ts`, `packages/protocol/src/events.ts`, `docs/specs/0027-maru-server.md` (§3.2 backup).

**Depends on.** Issue 1.

## 6. feat(desktop): keep an offline cache of notes and sync it

**Problem.** The app has no notes, and nothing keeps an edit safe while the server is out of reach.

**Proposal.** Spec 0040 §3.2, §3.3, §3.6 on Desktop.

- `apps/desktop/src/main/notes/`: the cache folder keyed by `dataId`, state files written by rename, pending logs with `fsync`, the 250 ms push batching, sync on reconnect in batches of 100, `reset` handling, quarantine, and pending media upload.
- IPC that gives the renderer a note's state and relays updates both ways as `Uint8Array`, and the per-note save state.
- The fake server learns the note methods, so later desktop issues and the UI audit run without a real server.
- Adds `yjs` to the desktop app.

**Acceptance criteria.**

- [ ] An edit made while disconnected survives an app restart and reaches the server after reconnect.
- [ ] Two app instances edit the same note offline and end with the same text after both reconnect.
- [ ] A changed `dataId` moves pending logs to quarantine and pushes nothing.
- [ ] A killed process during a state write leaves the old state file readable.
- [ ] Live check: run the built app against a temporary daemon, create a note with `maru note new`, stop the daemon, edit the note through the IPC test hook, start the daemon. Pass when `maru note cat` shows the edit.

**Files likely touched.** new `apps/desktop/src/main/notes/` (cache, sync, ipc), `apps/desktop/src/main/server/client.ts`, `apps/desktop/src/main/server/fake-server.ts`, `apps/desktop/src/preload/index.ts`, new `apps/desktop/src/shared/notes.ts`, `apps/desktop/package.json`, `THIRD_PARTY_NOTICES.md`.

**Depends on.** Issue 1.

## 7. feat(desktop): open notes in panes with the CodeMirror editor

**Problem.** There is no screen for notes.

**Proposal.** Spec 0040 §5.1 and the editor core of §5.2.

- Pane kinds `note` and `notes`, the layout version step, and the palette entries **New note** and **Search notes** with shortcuts checked against `appShortcuts.ts`.
- The notes home: tree with drag to move, **Recent**, **Inbox**, **Trash**.
- The editor: CodeMirror 6, `@codemirror/lang-markdown`, `y-codemirror.next`, the title field, and the properties header for pages.
- Adds the CodeMirror packages and `y-codemirror.next`.

**Acceptance criteria.**

- [ ] A note opens as a tab in the default tab group, moves to its own pane and window, and is restored after an app restart.
- [ ] Typing in one pane shows in a second pane of the same note at once.
- [ ] Moving a note in the tree into its own child shows the server's refusal.
- [ ] `npm run ui:audit` has the empty notes home, the tree, an open note, and the trash. DESIGN.md describes them.
- [ ] Live check: two built app instances paired with one temporary daemon. Pass when a line typed in one appears in the other within 5 seconds (the M3 sync criterion, Desktop to Desktop until Web exists).

**Files likely touched.** `apps/desktop/src/shared/workspace-layout.ts`, new `apps/desktop/src/renderer/notes/` (home, editor, tree), `apps/desktop/src/renderer/workspace/workspaceStore.ts`, `apps/desktop/src/renderer/appShortcuts.ts`, `apps/desktop/package.json`, `THIRD_PARTY_NOTICES.md`, `scripts/ui-audit.mjs`, `DESIGN.md`.

**Depends on.** Issues 4 and 6.

## 8. feat(desktop): draw Markdown as a live preview in the note editor

**Problem.** The editor shows raw Markdown.

**Proposal.** The live preview of spec 0040 §5.2: marks hidden outside the cursor's line, headings, emphasis, inline code, links as labels, images inline through signed media URLs, task boxes that toggle, rules, quotes, callouts, `<details>` blocks that fold, and tables as a grid. Copy what fits from the reference repository's CodeMirror live preview and record it in `docs/PROVENANCE.md`.

**Acceptance criteria.**

- [ ] Each element renders outside the cursor's line and shows source on it, in a test per element.
- [ ] A task box click changes `- [ ]` to `- [x]` in the document, and the change syncs.
- [ ] A 2,000-line note scrolls and types with no frame over 50 ms in the desktop performance harness.
- [ ] `npm run ui:audit` has a note with every element in both themes. DESIGN.md describes them.
- [ ] Live check: open a synthetic note with every element in the built app. Pass when the screenshot shows each one drawn.

**Files likely touched.** new `apps/desktop/src/renderer/notes/preview/`, `apps/desktop/src/renderer/notes/editor`, `docs/PROVENANCE.md`, `scripts/ui-audit.mjs`, `DESIGN.md`.

**Depends on.** Issue 7.

## 9. feat(desktop): link, find backlinks, and search notes

**Problem.** Notes cannot point to each other in the app, and nothing finds a note by its text.

**Proposal.** Spec 0040 §5.2 (links, `[[` completion, paste of files, backlinks) and §5.4.

- `[[` completion over cached titles and aliases with **Create**, id links drawn with the target's title, click and modifier-click, unresolved links with **Create note**.
- Paste and drop of files with the offline media path of issue 6.
- **Linked from N notes** below the body.
- Search in the notes home with snippets, and title-only search offline with its message.

**Acceptance criteria.**

- [ ] Completing `[[Proj` inserts an id link, and renaming the target updates the drawn label.
- [ ] An image pasted offline shows at once and uploads after reconnect, with the same media id.
- [ ] The backlinks section lists every linking note with a snippet.
- [ ] Offline search finds by title and says that full text needs the server.
- [ ] `npm run ui:audit` has completion, backlinks, results, and offline search. DESIGN.md describes them.
- [ ] Live check: in the built app against a temporary daemon with 500 synthetic notes, search a Korean two-character word. Pass when the right note is the first result.

**Files likely touched.** new `apps/desktop/src/renderer/notes/links/`, new `apps/desktop/src/renderer/notes/search/`, `apps/desktop/src/renderer/notes/editor`, `apps/desktop/src/main/notes/`, `scripts/ui-audit.mjs`, `DESIGN.md`.

**Depends on.** Issues 2 and 7.

## 10. feat(desktop): show collections as tables, boards, and lists

**Problem.** A collection opens as a page with no rows.

**Proposal.** Spec 0040 §5.3: view tabs, table with in-place cell editing, board with drag between groups, list, filter and sort editors stored in the collection's document, **New** with the view's filters applied, the schema editor, and the properties header of a row.

**Acceptance criteria.**

- [ ] Each property type can be edited in a table cell and in a row's header.
- [ ] Dragging a card on a board changes its `select` value, and the change syncs.
- [ ] A filter changed on one device shows on another.
- [ ] A table of 3,000 rows scrolls with no frame over 50 ms.
- [ ] `npm run ui:audit` has a table, a board, a list, the filter editor, and an empty collection. DESIGN.md describes them.
- [ ] Live check: in the built app against a temporary daemon, add a row from a board view filtered by status. Pass when `maru collection query` shows the row with that status.

**Files likely touched.** new `apps/desktop/src/renderer/notes/collections/`, `apps/desktop/src/renderer/notes/editor`, `scripts/ui-audit.mjs`, `DESIGN.md`.

**Depends on.** Issues 3 and 7.

## 11. feat(desktop): show the save states and agent edits of a note

**Problem.** The user cannot tell whether a note is only on this computer, on the server, or in a backup, and cannot undo an agent's write.

**Proposal.** Spec 0040 §3.7, §2.8 in the app, and the conflict messages of §3.5: the header state, "Offline, N changes waiting", "Not backed up since", "Backups are on the same disk as the data", the revision line with **Undo**, "Moved to trash on `<device>`" with **Restore**, the **Not saved on server** list with **Export as Markdown**, and the Go back warning text of spec 0038 for notes.

**Acceptance criteria.**

- [ ] With the fake server delaying its answers, the header moves from "Saved on this Mac" to "Saved on server" to "Backed up `<time>`" in that order, and never skips back.
- [ ] A backup folder on the same disk never shows "Backed up".
- [ ] **Undo** on an agent's revision restores the text and keeps later typing.
- [ ] The quarantine list exports a note as a Markdown file.
- [ ] `npm run ui:audit` has every state of the table in §3.7 and each message of §3.5. DESIGN.md describes them.
- [ ] Live check: in the built app against a temporary daemon, write a note, stop the daemon, type, start it, then run `maru backup` through the schedule. Pass when the header shows the three states in order.

**Files likely touched.** new `apps/desktop/src/renderer/notes/status/`, `apps/desktop/src/renderer/notes/editor`, `apps/desktop/src/main/notes/`, `apps/desktop/src/renderer/assistant/DevicesSettings.tsx` (warning text), `scripts/ui-audit.mjs`, `DESIGN.md`.

**Depends on.** Issues 4, 5, and 7.

## 12. feat(server): serve notes over MCP with agent tokens

**Problem.** Outside agents still use the knowledge-vault MCP server, and bots cannot read notes.

**Proposal.** Spec 0040 §6.

- The six tools of §6.3 on one handler, with revisions before writes and `[[…]]` resolution.
- Streamable HTTP at `/mcp` with the bearer check, the `Origin` check, and audit rows. `maru mcp` over stdio through the socket.
- `mcp_tokens`, `mcp.token.list / add / remove`, `maru mcp token ls / add / rm`. The turn token is refused.
- `plugins/notes/` (`mcp.json`, `maru.json` with effects, and a skill), installed once on the first start after the update that ships it. A user who removes it is not asked again.
- The methods and the command only. Settings → Notes → **Agent access** is a follow-up.

**Acceptance criteria.**

- [ ] Each tool works over stdio and over HTTP against a temporary daemon.
- [ ] A missing, wrong, or revoked token gets 401. A read-only token gets an error on a write. A request with a browser `Origin` is refused.
- [ ] Each write through a token writes an audit row with the token name and a revision.
- [ ] A bot in a test turn finds a note through `connector_search` and reads it with `connector_call`, and a write follows the bot's permission mode.
- [ ] The token is shown once and only its hash is in the database.
- [ ] Live check: register the endpoint in a real Claude Code with `claude mcp add` against a temporary daemon (opt-in, as for other real CLI runs). Pass when Claude Code's `search_notes` call returns a synthetic note and its `add_to_inbox` call appears in `maru note cat Inbox`.

**Files likely touched.** new `apps/server/src/notes/mcp/` (tools, http, stdio, tokens), `apps/server/src/daemon/http.ts`, new `apps/server/src/cli/mcp.ts`, new `plugins/notes/`, `apps/server/src/plugins/`, `packages/protocol/src/methods.ts`.

**Depends on.** Issues 2, 3, and 4.

## 13. feat(server): import notes in batches with the missing-items report

**Problem.** The two importers need one idempotent write path and one report, or each will count and resolve differently.

**Proposal.** Spec 0040 §7.2, §7.5, §7.6.

- `note.import`: a batch of converted notes with source ids, written in one transaction through `import_sources`, with revisions for changed notes and one `note` event per note at commit.
- `import_runs` with resume, the source root note, link resolution after all items exist, and duplicate detection.
- The report builder (`report.json`, `report.md`, the report note), the plain-text check, and the pass check that prints `PASS` or the failing criteria.
- The reader interface that issues 14 and 15 implement, with a synthetic test source.

**Acceptance criteria.**

- [ ] A synthetic source imports, and a second run reports zero created and zero updated.
- [ ] A run killed after half its batches resumes and ends with the same notes as an uninterrupted run.
- [ ] A merged duplicate and a possible duplicate each appear in the report as specified.
- [ ] Each pass criterion of §7.6 fails the check when the synthetic source breaks it.
- [ ] Live check: run the synthetic source through `maru import` in a temporary daemon. Pass when the report note opens and the pass check prints `PASS`.

**Files likely touched.** new `apps/server/src/notes/import/` (core, report, duplicates, plaintext), `apps/server/src/cli/import.ts`, `packages/protocol/src/methods.ts`.

**Depends on.** Issues 2, 3, and 4.

## 14. feat(server): import an Obsidian vault

**Problem.** The vault's notes, front matter, links, and attachments must move with nothing lost.

**Proposal.** Spec 0040 §7.4 as a reader for the core of issue 13, and `maru import obsidian --label --from [--dry-run]`. Adds `yaml`.

**Acceptance criteria.**

- [ ] A synthetic vault with folders, front matter, aliases, every link form of §7.4, embeds, attachments, an unreferenced file, a `.canvas` file, and a `.obsidian` folder imports, and its report passes.
- [ ] Name resolution follows the order of §7.4, and an ambiguous name is listed.
- [ ] The vault folder's files and modification times are unchanged after the run.
- [ ] Live check: import a synthetic vault of 300 notes into a temporary daemon. Pass when the report prints `PASS` and a second run reports no changes.

**Files likely touched.** new `apps/server/src/notes/import/obsidian.ts`, `apps/server/src/cli/import.ts`, `apps/server/package.json`, `THIRD_PARTY_NOTICES.md`.

**Depends on.** Issue 13.

## 15. feat(server): import Notion pages, blocks, and files through the API

**Problem.** Notion pages, their blocks, and their hosted files must move before the files' links expire.

**Proposal.** The page half of spec 0040 §7.3, as a reader for the core of issue 13.

- `maru import notion --label [--dry-run] [--forget]` with the hidden secret prompt and the sealed entry.
- The pinned API version, the request pacing and `Retry-After`, search, recursive block children, and the block mapping table.
- Hosted files downloaded when read. External files kept as links.
- A fake Notion server in tests that returns every mapped block type and an expiring file link.

**Acceptance criteria.**

- [ ] Every row of the block mapping table converts as specified, in a table test.
- [ ] A file link that expires during the run is fetched again from a fresh block read, not failed.
- [ ] The secret is not in an argument list, a log, or the report.
- [ ] A `429` slows the run and loses nothing.
- [ ] Live check: import from the fake Notion server through the CLI into a temporary daemon. Pass when the report's page and attachment counts match the fake server's.

**Files likely touched.** new `apps/server/src/notes/import/notion/` (client, blocks, files), `apps/server/src/cli/import.ts`, `apps/server/src/secrets/store.ts`.

**Depends on.** Issue 13.

## 16. feat(server): import Notion databases and check the export inventory

**Problem.** Notion databases, their properties, and their relations are the hardest part to keep, and the API alone cannot prove that no page was missed.

**Proposal.** The database half of spec 0040 §7.3.

- Data sources to collections, rows, the property mapping, relations through the page property endpoint past 25 items with paired properties, `snapshot` values, and default views.
- `--inventory <export.zip>`: read page ids and titles from the archive's file names, and report every id the API did not return as missing.

**Acceptance criteria.**

- [ ] Every property type of the mapping converts as specified, in a table test.
- [ ] A relation of 30 items keeps all 30 edges, and the paired property shows them.
- [ ] A page in the inventory and not in the API fails the report, and passes after the fake server returns it.
- [ ] Live check: import a fake workspace with two databases related to each other. Pass when the report prints `PASS` and `maru collection query` returns the related rows.

**Files likely touched.** new `apps/server/src/notes/import/notion/` (databases, properties, inventory), `apps/server/src/notes/import/report.ts`.

**Depends on.** Issue 15.

## Follow-ups that are not in this plan

- Settings → Notes → **Agent access** in the desktop app (spec 0040 §6.2). Until then, tokens are made with `maru mcp token add`.
- The owner's migration and the removal of the two connections (spec 0040 §7.7), after the owner confirms the proposal.
- The open questions of spec 0040.
