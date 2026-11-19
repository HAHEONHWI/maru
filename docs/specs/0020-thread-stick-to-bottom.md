# 0020. Thread stick-to-bottom while a reply streams

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #211, #269 (new-messages pill)
- Related: DESIGN.md (Thread / Jump to latest), `Thread.tsx`, `stickToBottom.ts`

## Goal

While an assistant reply streams, the conversation follows the growing tail only when the user is at (or near) the bottom. Scrolling up to read earlier messages must not be yanked back by every new chunk.

## Problem

`Thread` scrolled to `scrollHeight` on every tail change whenever a scroll-position check still thought the view was near the bottom. Fast streaming races with wheel / trackpad / scrollbar motion, so a scroll up never sticks and the user cannot read history until the run ends.

## User stories

- Auto-scroll follows the stream only while the viewport is within a small threshold of the bottom.
- Any user scroll toward older content (wheel, trackpad, keyboard page/home, scrollbar drag, touch) immediately pauses auto-follow; later chunks must not move the view.
- A **Jump to latest** control appears while paused; a new-content indicator marks growth that arrived during the pause. Clicking it, or scrolling back to the bottom, resumes following.
- Sending a new message scrolls to the bottom and resumes following.
- Height changes above the viewport (images loading, a work trace expanding) keep the reading position stable via overflow anchoring; the growing stream itself opts out of the anchor so the browser does not pin to the draft.
- When whole messages arrive while paused, a **New message** / **N new messages** pill takes the place of Jump to latest. Clicking it scrolls the first new message into view and hides the pill. Reaching the bottom or sending also clears it (#269).
- Opening a chat that has a NEW divider still lands a third of the way above that divider and does not start in follow mode until the user returns to the bottom or jumps.
- Scrolling near the top of a Gateway chat loads the previous page. The view stays on the same message, a loading row shows while the page is in flight, and a start marker shows when nothing older remains.

## Scope

| In | Out |
| --- | --- |
| Stick / pause state machine driven by user scroll intent + near-bottom | Changing transcript / run streaming APIs |
| Jump to latest control with pending-new indicator | Per-message "scroll lock" toggles |
| New-messages pill with a count of unseen messages | Counting new messages in the sidebar (spec 0024 owns unread counts) |
| Resume follow after the user sends (new trailing user bubble) | Rail / subagent thread scroll (separate surfaces) |
| Pure helpers + Thread component tests | Electron GUI walkthrough on every agent run |
| Older Gateway pages prepended above the loaded rows | Server-bot `before` paging (spec 0027 §2.4 already specifies it) |

## Design

State lives in the thread scroller (`following`, `hasNew`, `unseen`), reduced by `stickToBottom.reduceStick`:

- **user-scroll-away** — wheel / touch / keys that move toward older content; also when a non-programmatic scroll leaves the near-bottom threshold.
- **content-grew** — tail signature changed; if paused, set `hasNew` and append the event's `newIds` to `unseen` (in order, once each). While following it changes nothing.
- **near-bottom-changed** — scroll settles within the threshold → resume and clear `hasNew` and `unseen`.
- **jump-to-unseen** — the pill was clicked → clear `hasNew` and `unseen`, stay paused.
- **jump-to-latest** / **user-sent** → follow, clear `unseen`, and scroll to the bottom.
- Programmatic scrolls set a short ignore flag so they do not flip the near-bottom reducer incorrectly.

### New-messages pill (#269)

`Thread` keeps a set of message ids it has already shown. A message is an assistant or system bubble or a briefing card; the user's own bubbles never count. On each tail change it passes the ids not yet in the set as `newIds`, so a streaming draft growing, a message re-rendering, or a transcript reload with the same ids adds nothing. The tail signature includes the last such message, so a reply that lands above a trailing row still counts.

While `unseen` is not empty the floating control reads "New message" or "N new messages" with a down chevron, and that text is its accessible name. Clicking it scrolls the first unseen message to the top of the view (`block: 'start'`, smooth unless `prefers-reduced-motion`), focuses it, and dispatches `jump-to-unseen`. Follow stays paused, so Jump to latest replaces the pill. If that message has left the thread, the click acts as Jump to latest. The thread is already an `aria-live` log, so the count is not announced separately. `following` still reaches the main process through `onFollowingChange` (spec 0024), so reading at the first new message does not mark the chat read.

The Jump to latest button is absolutely positioned at the bottom of `.thread-scroll` (not a card). Streaming drafts use `overflow-anchor: none` so anchoring prefers content above the viewport while paused.

### Older history

A Gateway chat's first `chat.history` read is the newest page (`limit` 200, no `offset`). The response's `hasMore` and `nextOffset` are the older-page cursor. `cursor` on that method is a forward delta and is not sent when paging backward. The main process keeps the cursor. The renderer asks for the previous page; it does not choose offsets.

When the loaded rows are mounted and the user is within 96px of the top, the thread asks for that page. Rows are prepended. An id already on screen is kept as it is, so the row shared by the two pages is not drawn twice and a live copy wins over the page. Scroll position stays on the same message: growth above the viewport is added to `scrollTop` only when the browser did not already anchor and the tail row did not change. A small "Loading older messages" row shows while the request is in flight. When the Gateway reports no older page, the thread shows "Start of conversation" and stops. A newest-page read (open, refresh, reconnect backfill) still replaces or merges the tail as before and resets the cursor, so an older page that was already in flight is dropped.

Chunked mount (#338) finishes the rows already loaded before the next page is requested. Server bots page with `before`, already specified in spec 0027 §2.4. Until switch-over, Gateway chats use `offset` / `nextOffset`. Both cursors feed this same upward scroll.

## Test plan

- Unit: near-bottom math, wheel/touch intent, reducer transitions (including `unseen` collection and every event that clears it), trailing user id for resume-on-send.
- Component: streaming growth while paused does not change `scrollTop`; Jump to latest resumes; a new user bubble resumes. Pill: two new bubbles while paused read "2 new messages" with `scrollTop` unchanged; draft growth and re-renders show no count; clicking scrolls the first new message into view (instantly under reduced motion) and hides the pill; scrolling back to the bottom or sending clears it; following never shows a count.
- Older pages: scrolling near the top requests the previous page once; prepending grows `scrollTop` by the added height; the loading row and the start marker show; a boundary id is kept once. A `nextOffset` that does not advance stops the cursor.

## Open questions

None for this slice.
