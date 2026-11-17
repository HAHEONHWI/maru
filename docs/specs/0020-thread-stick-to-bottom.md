# 0020. Thread stick-to-bottom while a reply streams

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #211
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
- Opening a chat that has a NEW divider still lands a third of the way above that divider and does not start in follow mode until the user returns to the bottom or jumps.

## Scope

| In | Out |
| --- | --- |
| Stick / pause state machine driven by user scroll intent + near-bottom | Changing transcript / run streaming APIs |
| Jump to latest control with pending-new indicator | Per-message "scroll lock" toggles |
| Resume follow after the user sends (new trailing user bubble) | Rail / subagent thread scroll (separate surfaces) |
| Pure helpers + Thread component tests | Electron GUI walkthrough on every agent run |

## Design

State lives in the thread scroller (`following`, `hasNew`), reduced by `stickToBottom.reduceStick`:

- **user-scroll-away** — wheel / touch / keys that move toward older content; also when a non-programmatic scroll leaves the near-bottom threshold.
- **content-grew** — tail signature changed; if paused, set `hasNew`.
- **near-bottom-changed** — scroll settles within the threshold → resume and clear `hasNew`.
- **jump-to-latest** / **user-sent** → follow and scroll to the bottom.
- Programmatic scrolls set a short ignore flag so they do not flip the near-bottom reducer incorrectly.

The Jump to latest button is absolutely positioned at the bottom of `.thread-scroll` (not a card). Streaming drafts use `overflow-anchor: none` so anchoring prefers content above the viewport while paused.

## Test plan

- Unit: near-bottom math, wheel/touch intent, reducer transitions, trailing user id for resume-on-send.
- Component: streaming growth while paused does not change `scrollTop`; Jump to latest resumes; a new user bubble resumes.

## Open questions

None for this slice.
