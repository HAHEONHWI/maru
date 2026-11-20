# 0018. Agent-first conversations, bot-to-bot messages, and groups

- Status: implemented (phases 1–4)
- Milestone: M2 (Desktop workspace)
- Issue: #192 (phase 3: #208, phase 4: #238)
- Related: [PRODUCT.md](../PRODUCT.md) §4–§6, [POSITIONING.md](../POSITIONING.md), [DESIGN.md](../../DESIGN.md), [FUTURE.md](../FUTURE.md) F2, specs [0001](0001-assistant-panel.md)·[0002](0002-routines-and-briefings.md)·[0004](0004-memory-and-profile.md)·[0006](0006-maru-bots-and-skills.md)·[0010-agent-appearance](0010-agent-appearance.md)·[0011](0011-hide-test-sessions.md)·[0013](0013-m2-workspace-shell.md)

## Decisions

Owner decisions recorded for #192 (2026-11-17). Patterns come from public design notes on persistent agent UIs (bot roster, presence, bot computer, routines in the transcript) and from workspace-vs-chat practice (brief / decisions / results as files). Maru stays generic and open source; product names in Sources are references only.

| # | Topic | Decision |
| --- | --- | --- |
| a | Conversation model | One conversation per bot: Gateway session key `agent:<id>:main`. Older Maru chat sessions are hidden entirely. There is no "previous chats" list. **New topic** (composer `+` menu, `⌘⇧N` / `Ctrl+Shift+N`, and palette) inserts a topic divider before the next message in the same conversation; it does not create a new Gateway session. The `+` button in the title bar and sidebar rail opens **New bot** (`agents.create`). |
| b | Sidebar | A **bot roster**. Pinned bots sit in a grid sized to the sidebar width; unpinned bots are a list below. Pin / unpin / hide. Layout steps (wide / medium / rail) follow sidebar width (#225). Rows show name, avatar, and a last-message preview. Pinned tiles are the avatar and the name only. One avatar carries status (idle, thinking, working, waiting, blocked, done); rail hover shows name + current action. |
| c | Bot delete | Users can delete a bot from Maru. That removes the Gateway agent, with a confirmation dialog. |
| d | Routines in the conversation | Routine results appear as collapsible cards in the bot's main conversation, ordered by time. There is no separate Briefings tab (owner decision 2026-11-19, see [Routines as cards](#routines-as-cards-in-the-bot-conversation)). Quiet runs show nothing. Gateway cron config is unchanged. |
| e | System events | The transcript can show system events: routine created / changed, settings changed, bot-to-bot messages, background-task notices. |
| f | Bot-to-bot and teams | Bots may message each other (reverses spec 0001's "specialists do not message each other" rule). Team chats hold up to **6** bots (owner decision #442: UI says "Team" everywhere; internal keys and wire markers stay `group`). The Chief of Staff splits the work. Replies show the sending bot. Each bot keeps its own conversation and memory. |
| g | Bot computer | Three levels: status icon, pinned preview panel, full-screen takeover. Related later work for a dedicated agent VM stays in [FUTURE.md](../FUTURE.md) F2; this spec covers the Maru UI levels that sit on OpenClaw computer / browser tools. |
| h | Account vs per-bot | Tools and skills are **account-wide**. Memory, routines, and work files are **per bot** (shown in a **bot info** panel). Long work leaves brief / decisions / results as files in the bot workspace. |
| i | Ship order | Four implementation PR phases (below). This PR is docs only. |

## Goal

Treat the bot, not the chat thread, as the primary object in the Desktop panel. One persistent conversation per bot, a roster sidebar, routines and system events in the transcript, optional bot-to-bot and small groups, and a quiet path into each bot's computer.

## User stories

- I open Maru and pick a bot from the roster; I am always in that bot's one conversation, not choosing among many past chats.
- I press New chat when the topic changes; a divider appears and I keep talking in the same session.
- I pin the bots I use every day into a grid; the rest stay in a short list.
- I see at a glance whether a bot is idle, thinking, working, waiting, blocked, or done, and hover for the current action.
- I delete a bot I no longer need, confirm once, and the Gateway agent is gone.
- A morning briefing lands as a card in my chat with the bot, at the time it ran, and I reply to it in the normal composer.
- When a bot creates a routine, changes a setting, messages another bot, or finishes background work, I see a system event in the transcript.
- I ask the Chief of Staff to coordinate a small group (up to six bots); replies show who spoke; each bot still has its own memory.
- I glance at a bot computer status icon, pin a preview while I stay in chat, or take over full screen when the bot needs me.
- I open bot info and see that skills are shared across my account while this bot's memory, routines, and work files stay with it.
- After a long research job I find `brief`, `decisions`, and `results` files in the bot workspace instead of hunting through prose.

## Scope

| In | Out |
| --- | --- |
| Spec + updates to 0001 / 0002 / 0011 | Runtime code in this PR |
| One `agent:<id>:main` conversation; hide older Maru chats | Migrating or deleting old Gateway sessions automatically (open question) |
| Roster sidebar (pin grid + unpinned list), status on avatar | Redesigning avatar art (stays [0010](0010-agent-appearance.md)) |
| Bot delete with confirmation → Gateway agent removal | Soft-delete / archive of bots |
| Routine result cards in the bot conversation | Changing Gateway cron schema or announce targets |
| System event rows in the transcript | A separate activity-only product surface for those events |
| Bot-to-bot messages; groups of ≤6; Chief of Staff routing | Team shared bots for multiple humans ([0006](0006-maru-bots-and-skills.md) out of scope) |
| Bot computer UI levels (status / preview / takeover) | Shipping FUTURE F2 dedicated VM as part of phase 4 |
| Account-wide tools/skills; per-bot memory, routines, work files; bot info panel | Moving OpenClaw skill storage off the account |
| DESIGN.md updates in the implementation PRs that change chrome | Token / contrast changes in this docs PR |

## Design

### One conversation per bot

- Canonical session key: `agent:<id>:main` (same family as Settings → Workspaces **Default bot** in [0005](0005-background-runs.md)).
- Opening a bot always focuses that session. The sidebar has no Recent / previous-chats list.
- Older Maru-created chat keys for that agent (for example historical `agent:<id>:maru-…` chats) stay out of the UI entirely. Spec [0011](0011-hide-test-sessions.md) is retired: no session list remains, so there is nothing to filter.
- **New topic** (composer `+` menu, `⌘⇧N` / `Ctrl+Shift+N`, and palette) stamps a topic divider in the open conversation; consecutive empty stamps collapse into one divider, and a divider renders only once a message follows it (never as a trailing empty divider). It does not call `sessions.create` for a new main chat. The `+` button in the title bar and collapsed sidebar rail opens **New bot** (`agents.create`). Subagent sessions and isolated cron runs stay as today under 0001 / 0002 / 0005.
- **New bot** asks only for a name and an avatar (one of the twelve shapes and one of the ten colour tokens). The dialog title is sentence case, "New bot". A large centred preview sits above a centred name field (placeholder "Name your bot"). Shapes are unboxed; the selected shape has a subtle ring. Colour swatches are small circles, about 32px, in two rows. Cancel and Create sit at the bottom right. Create stays disabled until the name is non-empty. Enter creates (except on Cancel and Close, which keep their own action) and Esc cancels. Create sends the name only: the Gateway default model, no role title, and no starting instructions. The model stays editable in the composer and in Settings → Account → Model fallbacks. Bot info still shows a role title when the bot has one, and Edit agent still changes the avatar and display name. The dialog closes on Create and shows a dimmed placeholder until `agents.create` returns a real id ([0023](0023-optimistic-mutations.md)).

### Bot roster sidebar

```text
┌─ sidebar (wide) ──────────┐
│ ┌──┐ ┌──┐ ┌──┐            │  pinned grid (3 cols when wide)
│ │  │ │  │ │  │            │
│ └──┘ └──┘ └──┘            │
│ · Bot name · preview      │  unpinned list (last main message)
│ · Bot name · preview      │
│ ▸ Hidden bots N           │  collapsible
│ Account …                 │
└───────────────────────────┘
```

- Pinned bots: avatar grid; column count follows the live sidebar width (wide ≥260 px → 3; medium 160–259 px → 2 then 1; rail → avatar column). A tile is the avatar (`--size-avatar-xl`) and the name in `--text`. It does not show the role title or the worker status line. Every tile is that one column wide, whatever the name length; a name that does not fit ends in an ellipsis. Incomplete last rows (a lone bot, or any short final row) are centred in the bot area; full rows keep column alignment; keyboard order stays left-to-right. See DESIGN.md and [0009-sidebar-and-rail-resize](0009-sidebar-and-rail-resize.md).
- Unpinned: list with a `--size-avatar-md` avatar, name, and a one-line preview of `agent:<id>:main` (shorter in medium), or the worker subtitle when one is active.
- Pin / unpin / Hide bot from the bot context menu (same place as Edit agent in [0010](0010-agent-appearance.md)). Hidden ids live in `maru.hidden-agents`.
- Rail: pinned avatars, divider, unpinned avatars; tooltips show name + current action; bottom stacks sidebar toggle, New bot, New team, and the account avatar. Dragging below the medium minimum snaps to the rail; the toggle restores the last expanded width.
- Status on the avatar (not a second badge system): `idle` · `thinking` · `working` · `waiting` · `blocked` · `done`. Map Gateway / run signals onto this set in implementation; keep PRODUCT.md §4.9 steerability.
- Hover (and accessible name) shows the current action string when one exists.
- Name and title use resolved appearance ([0010](0010-agent-appearance.md)); title is the bot's short role line (Gateway description or local override — exact field in phase 1).
- Bots added or removed outside Maru (the OpenClaw CLI or another Gateway client) show up without reconnecting. The Gateway event `config.changed` means a config write was saved; its payload has no roster. Maru debounces that event and reads `agents.list` again. The same read runs when the window gains focus and every three minutes while connected, and it does not run while disconnected. One read is in flight at a time. The sidebar updates only when the roster changed. Chats of a removed bot leave the index. If the open bot was removed, the view moves to the default bot, or to no bot when the roster is empty.

### Delete bot

- Bot menu → Delete → confirmation Dialog naming the bot and that the Gateway agent will be removed.
- On confirm: Gateway agent removal (`operator.admin` or the protocol equivalent). Local appearance overrides and pin state for that id are cleared.
- Audit per [0003](0003-approvals-and-safety.md). Failure shows the Gateway reason; the bot stays.

### Routines as cards in the bot conversation

- When a routine for bot `id` finishes with output, Maru shows a result card in that bot's main conversation `agent:<id>:main`, placed by time among the chat messages. The card shows the time, the routine name, and the Markdown body, and it collapses to its header. Gateway cron jobs, schedules, and session keys for execution stay as in [0002](0002-routines-and-briefings.md); only the presentation is Maru-side.
- Routine sessions are every key `isBriefingSession` matches (`agent:<id>:briefing`, `agent:<id>:cron:…`). Maru reads them alongside `agent:<id>:main` and treats them as part of that chat: a routine session key opens the bot's main chat, a notification for a routine reply opens it, and reading it marks every routine session of the bot read.
- A quiet run (`NO_REPLY`, `HEARTBEAT_OK`, or no content) shows nothing in the chat, sends no notification, and adds no unread.
- Routine cards count as unread on the bot, like its replies ([0024](0024-notifications-and-unread.md)). There is no separate briefing count.
- The user replies under a card with the normal composer. Cards have no "Ask about this" action.
- Briefing schedule editing stays in Settings → Briefings and bot info (#285, #335). Upcoming routines controls in the rail stay ([0002](0002-routines-and-briefings.md) #71 / #89).
- History. Phase 2 (#203) merged the cards into the main chat with Briefings as a filter. A later revision moved them to a separate Briefings tab because briefing output buried the conversation. The owner reversed that on 2026-11-19: the feed belongs in the bot's chat, and quiet runs are hidden so they no longer add noise.

### System events

Transcript rows (not assistant bubbles) for at least:

| Event | When |
| --- | --- |
| Routine created / changed | User or bot defines or edits a routine |
| Settings changed | Relevant bot or account setting change that should be visible in context |
| Bot-to-bot message | A bot messages another (summary + open) |
| Background task notice | Background run started / finished / failed for this bot ([0005](0005-background-runs.md)) |

Events are readable, actionable where useful (open routine, open other bot, open run), and never embed secrets or personal payloads.

### Bot-to-bot messages and teams

- Specialists **may** message each other and wait when the work needs it. Spec 0001's earlier "do not message other agents" rule is reversed for this product direction; fire-and-forget delegation to a specialist session remains valid when no reply is required.
- **Team chat:** at most **6** bots in one room. The Chief of Staff (default coordinator agent) splits work across members. Each reply shows the sending bot's avatar and name.
- Each bot keeps its own `agent:<id>:main` conversation and per-bot memory ([0004](0004-memory-and-profile.md)). The team thread is shared context for the job; it does not merge memories.
- **One head per bot.** A bot in a team is the same agent with the same conversation as its 1:1 chat, like a person in a DM and in a team chat. When the user names a bot in a team, that bot answers there itself, from its `main` conversation. Nobody relays or paraphrases its answer.

#### Phase 3 design (resolved)

| Piece | Decision |
| --- | --- |
| Team session | Dedicated Gateway session `agent:<coordinator>:group-<slug>`, owned by the default bot (coordinator). Created with `sessions.create` + `label` / `displayName` = team name. |
| Maru metadata | Members and name also stored in renderer `localStorage` key `maru.bot-groups`, or in the paired Maru Server's client prefs (`prefs.groups.set`, spec 0027) when one is paired. Other OpenClaw clients can open the session and read the label/transcript; **member lists stay Maru-local** unless/until the Gateway exposes structured group membership. |
| Create UI | Sidebar → Teams → New team: name + checkboxes (2–6 bots). Coordinator is always included and locked. |
| User post (unaddressed) | Composer shows the user's text; `chat.send` prepends a `[Maru group: …]` preamble listing member ids, display names, titles, and `[coordinator]` / `[member]` so the coordinator can `sessions_send`. |
| User post (addressed) | A post that names members goes to each named bot's own `agent:<id>:main` with `chat.send`, one bot at a time in mention order, and not to the coordinator. Routing runs in the main process (`service.send`, `shared/groupRouting.ts`); the renderer passes the team's members and display names with the post. |
| Addressing | `@id`, `@Display Name`, or `@Name` anywhere (not inside a word or an email address), or a member's name or display name at the very start of the post (`Scout, …`). Case-insensitive; the longest name wins; repeats count once; names inside quoted lines (starting with `>`) do not count. Unknown names and bots outside the team address nobody. No member addressed → coordinator. Naming the coordinator sends to the coordinator's `main` like any member. Replies, edits, and regenerations stay in the session they target. |
| Direct preamble | First line `[Maru group direct: group-<slug> post=<id>]`, then a short note (answer yourself; Maru posts your reply in the group; do not relay with `sessions_send`), the roster, `User message:`, and the user's words verbatim. One post id per post across all named bots; idempotency key `<post id>:<agent id>`. |
| Why `main`, not a new session | `main` is the bot's one conversation, so it answers with the same memory and context as in 1:1 and remembers the exchange. `chat.inject` could copy the reply into the team session, but it needs `operator.admin`, writes a second copy, and depends further on the Gateway that Maru Server replaces (ADR 0013). So the team session keeps only coordinator traffic, and the team thread is a merged view. |
| Team thread | The team view wires `mergeGroupThread`, loads each member's `agent:<id>:main` transcript with `readSession` while the team is open, and refreshes it on that session's events (`run`, `index`, `message`). `mergeGroupThread` merges the team session with each member's `main` turns that carry this team's marker: the user's post (preamble removed, shown once even when sent to several bots) and that bot's assistant replies until the next user turn. Sorted by message timestamp; ties put the team session first, then the post, then replies. Each direct reply carries its author in `speakerAgentId` and lives in `agent:<id>:main`. A member's inter-session copy of a direct reply in the team session (same author, same text) is dropped so nothing shows twice. When a member's loaded page starts mid-turn (assistant replies before the first user message), the store calls `loadOlder` for that member, at most 3 more pages, until the opener appears; if it still does not, those leading replies render as that bot's messages at their own timestamps with no post link so replies never vanish. Live replies show at the bottom as soon as they arrive. Both `[Maru group: …]` and `[Maru group direct: …]` preambles are stripped before `reconcileOutbox` comparison and rendering, so the owner's post renders once with only the user's words and already-clean text passes through unchanged. |
| Attribution | In the team thread, each `GroupThreadEntry` renders as an attributed bubble (avatar + name) from `speakerAgentId` (coordinator replies, addressed bots' direct replies, and non-duplicate inbound inter-session or group-message bodies with the inter-session header stripped), or as the owner's bubble when `speakerAgentId` is `null`. Plain system lines and a saved assistant failure with empty text stay in time order. Other system events, such as a routine or a background task, stay and do not fold tool work. Working-for headers, standalone tool steps including outbound `sessions_send`, the Thinking line, and No reply are omitted. At most one collapsible activity row per working bot sits after the messages, showing the bot's avatar and, while it streams the text of its answer, only a `…` typing pill with no label; at every other time (tool calls, thinking, waiting, starting, compacting) no dots and its current step label (or "Working" until a step exists); activating it reveals that bot's hidden tool steps, subagents, and thinking for the current turn. In a member's own `main` 1:1 conversation, inbound traffic from a team session key and `[Maru group direct: …]` openers (or messages carrying a `fromGroup` / `groupName` field, read through one small helper via `readDirectGroupMarker`) render as a compact `from team <name>` system event instead of the raw preamble. |
| Direct bot-to-bot | Inbound `sessions_send` → system event `Message from <bot>`; outbound `sessions_send` tool row → `→ handed to <bot>`. |
| Agent-to-agent policy | Before creating a team, Maru reads `tools.agentToAgent` via `config.get`. If disabled, show an alertdialog naming `tools.agentToAgent.enabled`. Optional Enable uses `config.patch` only after explicit confirm (`operator.admin`). |
| Caps | UI enforces 2–6 members inclusive of the coordinator. |

A team thread shows merged messages in time order. Rows that share a timestamp keep team-session, direct-post, then direct-reply order within each source's transcript order. Day stamps, the New divider, and topic dividers use that sorted list. Activity rows have no timestamp and sit after every message. There is one row per working bot, showing its avatar and then either a `…` typing pill with no label while the bot is streaming the text of its answer, or, at every other time (tool calls, thinking, waiting, starting, compacting), no dots and the current live step label from `currentLiveStep` (falling back to "Working" rather than "{name} is typing"). Activating the row toggles the bot's hidden tool steps, subagents, and thinking for the current turn without bringing back the "Working for…" header. Idle bots have no row. The coordinator comes first when that bot is working, then the other ids in alphabetical order. A bot is working when the team view has an active run for that bot: a running run on the team session counts as the coordinator, an active direct run on a member's `agent:<id>:main` (`run-started` dispatched for it) counts as that member, and a running `sessions_send` step whose target is that bot also counts. A finished `sessions_send` does not leave an activity row, and runs on a member's non-main sessions do not trigger a team activity row.

### Bot computer (three levels)

| Level | UI | Intent |
| --- | --- | --- |
| Status | Icon (for example in the chat header / title chip) while the computer is active | Reassure without pulling attention |
| Preview | Pinned side panel; watch without leaving the conversation | Glance |
| Takeover | Full-screen remote view; user controls, then hands back | Help when blocked |

Implementation rides OpenClaw `computer` / `browser` / node tools (PRODUCT.md §7). A dedicated always-on agent VM remains [FUTURE.md](../FUTURE.md) F2.

#### Phase 4 design (resolved)

| Piece | Decision |
| --- | --- |
| Sources | Running chat-run steps whose tool is a computer / node / screen tool (desktop), a browser tool (browser), or `exec` / process (terminal on the Gateway host); live Workers from [0021](0021-orchestrated-jobs.md); and the bot's stated activity ("Browsing …") as a fallback. MCP prefixes are stripped before matching. |
| Frame | The latest image a bot or tool posted in the transcript (never a user upload), else the step's text output. Maru never synthesizes a screen. |
| Status | Title chip icon and a small roster avatar mark while a computer step runs, a non-stale Worker is live, or the activity names browsing / screen work. |
| Preview | The conversation's second column. Worker rows and the status icon open the same column; a Worker source renders the existing Worker pane, a tool source a matching "Computer" pane. One Workers watch per window stays owned by the conversation and is shared with the status icon. |
| Takeover | Full-window overlay; Esc returns to preview. Workers use their existing take control / release / steer path behind the shared Watching pill. Browser tool frames hand over to a maximized workspace browser pane. Gateway-host tools are watch-only. No new action path bypasses approvals. |
| Bot info | Dialog from the roster context menu and the title bar: identity, pin, memory link (rail Memory tab, [0020](0020-memory-and-artifacts.md)), routine rows (enable / run now / edit), work files via `agents.files` (`work/`, `artifacts/code/`, `artifacts/logs/`), link to Settings → Account. |
| Account | Settings → **Account** replaces "Models & accounts": shared tools (`tools.catalog`), shared skills (`skills.status`), then model accounts ([0019](0019-model-accounts.md)). Each list fails independently. |

### Account-wide vs per-bot; bot info; work files

| Layer | Scope |
| --- | --- |
| Tools and skills | Account-wide (shared capability) |
| Memory | Per bot (`MEMORY.md`, journals) |
| Routines | Per bot |
| Work files | Per bot workspace |

- **Bot info** panel: identity, title, pin state, memory entry points, routines summary, workspace files, link to shared skills/tools.
- Long work should leave durable files in the bot workspace (suggested names, not mandatory filenames): brief, decisions, results (and sources when useful). Chat remains the instruction surface; files are what you reopen next week. Aligns with POSITIONING.md (artifact over chat-only) without copying any third-party file layout.

### Implementation phases (separate PRs)

| Phase | Ships |
| --- | --- |
| 1 | Roster sidebar + one conversation per bot + bot delete (+ DESIGN.md chrome for roster) |
| 2 | Routine cards in the bot conversation + system events (#203; the Briefings filter it added is removed) |
| 3 | Bot-to-bot messages + groups (≤6) + Chief of Staff split |
| 4 | Bot computer levels + settings / bot-info split (account tools vs per-bot memory·routines·files) |

## Security and approvals

- Delete bot and any Gateway agent mutation need confirmation and audit ([0003](0003-approvals-and-safety.md)).
- Bot-to-bot and group traffic must not leak account secrets into transcripts or system events.
- Computer takeover follows the same approval gates as other exec / browser actions (PRODUCT.md §4, FUTURE F2 when a dedicated VM exists).
- Work files stay in the bot workspace; sharing a Maru Bot package still strips memory and secrets ([0006](0006-maru-bots-and-skills.md)).

## Test plan

Docs PR (#192):

- `npm run check` on the branch (includes markdownlint).
- Grep that 0001 no longer forbids bot-to-bot messaging; 0002 points at in-conversation routine cards; 0011 notes the roster / no-Recent world.
- No personal data, private paths, or migrated note contents in the new text.

Implementation phases (later):

- Phase 1: opening any bot binds `agent:<id>:main`; New chat only inserts a divider; older Maru chat keys stay hidden; pin grid reflows with sidebar width; delete confirms and removes the Gateway agent (mock); appearance and pin state clear.
- Phase 2: a mock routine run renders a card on `main` in time order; a quiet run renders nothing and adds no unread; no Briefings tab is reachable; system event fixtures render and stay free of secrets.
- Phase 3: group capped at 6; coordinator split; reply attribution; per-bot memory unchanged; inter-session fixtures for inbound/outbound `sessions_send` and group keys.
- Phase 4: status → preview → takeover transitions; bot info shows account skills vs per-bot memory/routines/files; long-run fixture writes brief/decisions/results into the workspace.

## Open questions

1. Should Maru offer a one-time cleanup of orphaned historical chat sessions on the Gateway, or only hide them?
2. ~~Exact Gateway RPC for agent deletion and required scopes.~~ Resolved in phase 1: Gateway `agents.delete` with `operator.admin` (`AgentsDeleteParams.agentId`, optional `deleteFiles`).
3. ~~Where the group thread is stored.~~ Resolved in phase 3: dedicated Gateway session `agent:<coordinator>:group-<slug>` plus Maru-local `maru.bot-groups` for members/name (label synced via `sessions.create` / `sessions.patch`).
4. ~~How much of FUTURE F2 (dedicated VM) is required before phase 4 preview/takeover is useful on computer tools alone.~~ Resolved in phase 4: none for status and preview. Takeover control is real for Workers and the local browser pane; Gateway-host tools stay watch-only until F2.
5. Shared context for direct answers. An addressed bot sees only the post and roster, not earlier group messages, and the coordinator does not see direct exchanges. A later change may add a short digest of recent group messages to both preambles.

## Sources

Public references for the product direction (not dependencies, not copied UI):

- [Designing Grok Bot for a world of persistent agents](https://x.ai/news/designing-grok-bot) — roster, presence, computer levels, routines and system events in the transcript, account tools vs per-bot context, group size ~6.
- [Grok Bot FAQ](https://docs.x.ai/grok-bot/faq)
- [Channels put agents in one room](https://openbot.run/news/channels-put-agents-in-one-room)
- [AI agent workspace vs chat history](https://openbot.run/guides/ai-workspace-vs-chat) — brief / decisions / results as workspace files beside chat.
