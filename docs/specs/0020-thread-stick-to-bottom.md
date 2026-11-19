# 0020. Thread stick-to-bottom while a reply streams

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #211, #269 (new-messages count), #368 (scroll to bottom)
- Related: DESIGN.md (Thread / Scroll to bottom), `Thread.tsx`, `stickToBottom.ts`

## Goal

While an assistant reply streams, the conversation follows the growing tail only when the user is at (or near) the bottom. Scrolling up to read earlier messages must not be yanked back by every new chunk.

## Problem

`Thread` scrolled to `scrollHeight` on every tail change whenever a scroll-position check still thought the view was near the bottom. Fast streaming races with wheel / trackpad / scrollbar motion, so a scroll up never sticks and the user cannot read history until the run ends.

## User stories

- Auto-scroll follows the stream only while the viewport is within a small threshold of the bottom.
- Any user scroll toward older content (wheel, trackpad, keyboard page/home, scrollbar drag, touch) immediately pauses auto-follow; later chunks must not move the view.
- While the view is away from the bottom, one round **Scroll to bottom** button floats centred on the thread, just above the Workers dock (above the composer when the dock is hidden). A down arrow is the icon. The accessible name is "Scroll to bottom".
- Clicking it scrolls to the latest message and resumes following. The scroll is smooth, or an instant jump when the user prefers reduced motion. The button hides whenever the view is at the bottom, including right after that click.
- A new-content dot on the button marks streaming growth that arrived during the pause and is not a whole message yet.
- Sending a new message scrolls to the bottom and resumes following.
- Height changes above the viewport (images loading, a work trace expanding) keep the reading position stable via overflow anchoring; the growing stream itself opts out of the anchor so the browser does not pin to the draft.
- When whole messages arrive while paused, the same button shows "New message" or "N new messages" beside the arrow. It is not a second control. The count is part of the accessible name ("Scroll to bottom, N new messages"). Clicking still scrolls to the latest message and clears the count. Reaching the bottom or sending also clears it (#269, #368).
- Opening a chat that has a NEW divider still lands a third of the way above that divider and does not start in follow mode until the user returns to the bottom or scrolls to the latest message.

## Scope

| In | Out |
| --- | --- |
| Stick / pause state machine driven by user scroll intent + near-bottom | Changing transcript / run streaming APIs |
| One scroll-to-bottom button, with the unseen-message count on it | A separate Jump to latest control or a separate new-messages pill |
| Resume follow after the user sends (new trailing user bubble) | Rail / subagent thread scroll (separate surfaces) |
| Pure helpers + Thread component tests | Electron GUI walkthrough on every agent run |

## Design

State lives in the thread scroller (`following`, `hasNew`, `unseen`), reduced by `stickToBottom.reduceStick`:

- **user-scroll-away** — wheel / touch / keys that move toward older content; also when a non-programmatic scroll leaves the near-bottom threshold.
- **content-grew** — tail signature changed; if paused, set `hasNew` and append the event's `newIds` to `unseen` (in order, once each). While following it changes nothing.
- **near-bottom-changed** — scroll settles within the threshold → resume and clear `hasNew` and `unseen`.
- **jump-to-latest** / **user-sent** → follow, clear `unseen`, and scroll to the bottom.
- Programmatic scrolls set a short ignore flag so they do not flip the near-bottom reducer incorrectly. A smooth scroll to the bottom keeps that flag until the scroll ends (`scrollend`, or the next frame when the view is already near the bottom).

### Scroll to bottom (#269, #368)

`Thread` keeps a set of message ids it has already shown. A message is an assistant or system bubble or a briefing card; the user's own bubbles never count. On each tail change it passes the ids not yet in the set as `newIds`, so a streaming draft growing, a message re-rendering, or a transcript reload with the same ids adds nothing. The tail signature includes the last such message, so a reply that lands above a trailing row still counts.

The button is hidden while `following` is true. Otherwise it is the only floating control. With `unseen` empty its accessible name is "Scroll to bottom". With unseen messages the visible label is "New message" or "N new messages" and the accessible name is "Scroll to bottom, …" with that same text. Streaming chunks set `hasNew` without a count; the button then keeps an accent dot and its accessible name gains ", new messages". The thread is already an `aria-live` log, so the count is not announced separately. `following` still reaches the main process through `onFollowingChange` (spec 0024), so reading above the bottom does not mark the chat read.

Clicking the button dispatches `jump-to-latest` and scrolls the scroller to its latest message (`scrollTo` with `behavior: 'smooth'`, or an instant `scrollTop` write when `prefers-reduced-motion: reduce`). The button then hides because the view is following the bottom.

The button sits in `.thread-frame`, absolutely positioned at the bottom centre, so it floats over the thread and just above the composer dock (the Workers dock is the first block in that dock when it is shown). It is not inside the scrolling content. Streaming drafts use `overflow-anchor: none` so anchoring prefers content above the viewport while paused.

## Test plan

- Unit: near-bottom math, wheel/touch intent, reducer transitions (including `unseen` collection and every event that clears it), trailing user id for resume-on-send.
- Component: streaming growth while paused does not change `scrollTop`; the button is hidden at the bottom, appears after scrolling up, and a click scrolls to the bottom (smooth, instant under reduced motion) and hides it. A new user bubble resumes. Count: two new bubbles while paused read on that same button, with `scrollTop` unchanged and no second control; draft growth and re-renders show no count; scrolling back to the bottom or sending clears it; following never shows the button.

## Open questions

None for this slice.
