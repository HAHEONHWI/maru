# 0024. Notifications, Dock badge, and one unread source of truth

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #268 (notifications, unread), #269 (new-messages pill, see spec 0020)
- Related: spec 0020 (thread stick-to-bottom), spec 0021 (Workers), DESIGN.md (Sidebar count badge, Settings)

## Goal

The owner hears about a finished bot reply, a finished or failed Worker, or a request for input without watching the window. The sidebar badge, the Dock badge, and the NEW divider tell the same story about what is unread.

## Problem (audit, 2026-11-18)

| Piece | What existed | Why it did not work as a feature |
| --- | --- | --- |
| System notification | `briefingNotice` in the main process | Fired only for briefing (cron) sessions. Ordinary replies and Workers never notified. Only "window unfocused" was checked, not "another bot is open". |
| Dock badge | `app.setBadgeCount` in approvals | Showed pending approvals only. Unread replies never reached it. |
| Sidebar badge | `CountBadge` with `agent.unread` | Counted unread *sessions*, so five replies from one bot read as 1. |
| NEW divider | `firstUnreadId` with a renderer-only `readAt` | `readAt` lived in renderer memory and was set only when leaving a session, so it disagreed with the badge. |
| Read marking | `markRead` on open and on any change to the open session while focused | Marked read while the user was scrolled up. Replies that arrived while unfocused stayed unread after refocus. |
| Settings | none | No on/off, sound, preview, or mute. |

## User stories

- A bot finishes a reply while Maru is in the background or another bot is open: one macOS notification, title = bot name, body = the plain first line of the reply. Clicking it focuses Maru and opens that bot at the NEW divider.
- A Worker the bot started finishes, fails, or needs my input: one notification under the bot's name.
- The conversation I am looking at, focused, never notifies.
- A turn that posts progress messages and then a final reply, or a delivery mirror of the final, gives one notification.
- The Dock badge shows the total unread replies and clears as I read.
- Settings → Notifications: notifications on/off, sound on/off, show message preview on/off, and per-bot mute. The bot's ... menu has Mute / Unmute notifications. Settings persist across restarts.
- macOS Focus / Do Not Disturb applies as for any app. Maru never bypasses it.

## Scope

| In | Out |
| --- | --- |
| Turn-end notices for every Gateway session (bot chats, briefings, team threads) | Notifications for file-record Workers (local, cloud, CI) of bots whose Workers pane is not open: Desktop only polls those per open bot (spec 0021) |
| Subagent Worker finished / failed, any session needing input | Custom sounds, notification grouping per bot, reply-from-notification |
| Dock badge owned by one module (unread + pending approvals) | Windows / Linux taskbar badges beyond what `app.setBadgeCount` does |
| Unread count per session in the main process, read through timestamp for the divider | Persisting unread counts across app restarts (the Gateway `unread` flag persists; counts restart at 1 per unread session) |
| Settings section + per-bot mute | Per-session mute |

## Design

### Unread source of truth (main process)

Each `SessionRecord` gains two main-owned fields that Gateway updates never overwrite:

- `unreadReplies: number`: finished replies since the user last read the session.
- `readThrough: number | null`: Gateway timestamp of the newest message the user has read.

`Session.unreadCount` = `unread ? max(1, unreadReplies) : 0`. A routine session (`isBriefingSession`) counts `unread ? unreadReplies : 0` instead, so a quiet run (`NO_REPLY`, empty) that the Gateway still flags unread adds nothing; only visible routine replies count. The Gateway `unread` flag stays authoritative for read state across devices. When it turns false (read elsewhere), `unreadReplies` resets. `Session.readThrough` reaches the renderer with the index.

A session is **being read** when it is the open session, the window is focused, and the renderer reports that its thread is at the bottom (`following` in spec 0020). Replies that land while it is being read do not count. Becoming read (open, refocus, or scrolling back to the bottom) calls `markRead`, which patches the Gateway, resets `unreadReplies`, and sets `readThrough`. A bot's main chat also marks the routine sessions whose cards it shows, since the renderer never opens those directly.

The renderer reports the bottom state with `assistant.reading(sessionKey, atBottom)`. The NEW divider uses `session.readThrough` captured when the session opens, instead of the renderer-only `readAt`, which is removed. The sidebar badge sums `unreadCount` per bot, routine sessions included, because routine results show as cards in the bot's main chat (spec [0018](0018-agent-first-conversations.md)). There is no separate briefing count. While a bot's main chat is open, its routine sessions do not count on its badge. The Dock badge sums `unreadCount` over all sessions except hidden historical Maru chats (`agent:<id>:maru-…`), plus pending approvals.

### Turn coalescing

Notices are produced by a pure per-session reducer (`notices.ts`). Signals:

- **turn-started**: a run starts (chat or agent event), the session turns `running`, or a user message lands.
- **reply**: a visible assistant message lands (live message, promoted chat final, message tool). While a turn runs it only becomes the candidate body.
- **turn-ended**: the run ends (final, error), or the session stops `running`.
- **attention**: a session's attention becomes `needs-user`.

A turn end or a reply outside a turn opens a short settle window (`NOTICE_SETTLE_MS`, 800 ms). More signals in the window refine the body. When it closes, one notice is emitted and the session enters a grace period (`NOTICE_GRACE_MS`, 10 s) that drops duplicates such as a delivery mirror arriving after the final. A new turn (including a run first seen at its end) ends the grace period. After a turn that ended with nothing to show, a reply in the grace period still notifies.

A turn started by an inter-session relay, a system event, a heartbeat (`isHeartbeat`), or another internal user turn emits nothing and enters grace as if it had spoken, so its mirror does not notify either. A visible reply notifies with the session's bot name and the plain first line, and a click opens that session. A parent key is not enough to call a session a Worker: only a key with a `subagent` segment uses "Worker finished: <task>" / "Worker failed: <task>", naming the Worker task and opening the parent chat. Team chats keep that wording off. Real Worker completions still notify; the noise was treating every child as a Worker.

A later turn that starts within `NOTICE_BURST_MS` (400 ms) of a settle opening drops the pending notice, so a burst collapses to the latest reply. A turn that starts after that, but still inside the settle window, flushes the pending notice. The desktop notification uses the chat's session key as its `id`, so a newer notice for that chat replaces the one still on screen.

### Gating

One pure function decides whether a notice is shown:

1. Notifications off → none.
2. The bot (the parent bot for a Worker) is muted, or the notice's chat is in `mutedGroups` → none.
3. Window focused and the notice's session is visible (the open session, a routine session of the bot whose main chat is open, or a Worker of the open session) → none.

Shown notices use `silent: !sound`. With preview off the body is "New message" ("Worker finished", "Needs your input"). The body is the first non-empty line with Markdown stripped (headings, emphasis, code ticks, link syntax, list and quote markers), cut to the existing notice length. Electron's `Notification` goes through Notification Center, so macOS Focus applies with no extra code.

Clicking a notice focuses the window and pushes `open-session` for the session (the parent session for a Worker, the bot's main chat `agent:<id>:main` for a routine card). The view lands on the NEW divider, which sits above the first unread reply.

### Settings

`notifications.json` under the app's user data directory: `{ enabled, sound, preview, mutedAgents, mutedGroups }`, parsed at the boundary like the updater settings. Older files omit `mutedGroups` and read as none. IPC: `notifications:get`, `notifications:save`, `notifications:changed`. Settings → Notifications holds three switches and a list of bots with a mute switch each. The bot's ... menu toggles the same `mutedAgents` entry. A team's menu toggles `mutedGroups` by that team's session key (`withGroupMuted`), which mutes the team without muting the bot's other chats.

### Dock badge

`main/dock-badge.ts` owns `app.setBadgeCount`. Approvals and the assistant each set their own source; the badge shows the sum.

### Maru Server bots (spec 0027, task 1.14d)

A bot on a paired Maru Server has no settle window, no notice reducer, and no main-owned counts. The server owns the facts (spec 0027 §2.3) and the desktop renders them; the Gateway path above is unchanged.

- **Counts.** Each server conversation (main and team) is a `Session` with `unreadCount` = the server's `unread` and `readSeq` = its read-through `seq`. A `read` event or a `conversation` event updates the roster, which re-broadcasts the index, so every device shows the same numbers without polling.
- **Read marking.** `main/server/unread.ts` marks a chat read with `conversation.markRead` and the newest `seq` it has shown, only while the chat is open, the window is focused, and the renderer reports the bottom (`assistant.reading`). It sends nothing when the server already reads zero unread or is read through that `seq`. The other devices update from the `read` event.
- **NEW divider.** Server messages carry their `seq`. The divider sits above the first assistant row with a `seq` after the `readSeq` captured when the chat opens (`firstUnreadAfterSeq`).
- **Notifications.** Each `notice` event is one candidate notification. It passes through the same `gateNotice` (enabled, muted bot, muted team, focused and open). With preview off the body is "New message", "Reply failed", "Worker update", "Needs your input", or "Needs your approval". A click opens the notice's chat, which lands on the NEW divider.
- **Dock badge.** A separate `server-unread` source adds the server's unread counts of the bots the roster shows to the Gateway count and pending approvals.
- **Reactions, edit, and resend** call `message.react`, `conversation.edit`, and `conversation.retry` (1.8d). The `reaction` event from the server is applied to the same per-actor set as the call's result, so there is no optimistic copy that has to be reconciled.

## Security & approvals

No new outward action. Notification bodies use text the user already receives. Settings hold no secrets.

## Test plan

- Unit: the notice reducer (one notice per turn, mirror after final dropped, progress then final coalesced, reply outside a turn, internal and inter-session turns silent, burst collapsed to the latest, Worker done / failed only for a `subagent` session key, a parented group is a reply), gating (off, muted bot, muted group, visible, other bot open, unfocused), plain first line, settings parser, unread count and `readThrough` through Gateway changes and index reloads, Dock badge sum.
- Unit: a quiet routine run neither notifies nor adds unread; a visible routine reply notifies with the bot's main chat as its target.
- Renderer: sidebar badge sums replies and routine cards, and is not drawn when the bot is in `mutedAgents`; the divider uses `readThrough`; Notifications settings and the bot menu toggle `mutedAgents`; a team's menu toggles `mutedGroups`.
- Maru Server bots: two protocol clients on `FakeMaruServer` show the same count, read-through `seq`, divider, and Dock badge; a read on one updates the other from the `read` event with no new `bot.list` or `conversation.read`; a scrolled-up or unfocused reader marks nothing; a notice shows once, follows preview, sound, and mute, and its chat opens at the divider.
- Real macOS app: notification appearance, sound, click-to-open, Dock badge, Focus mode. Agents cannot run these on Linux CI.

## Open questions

None for this slice.
