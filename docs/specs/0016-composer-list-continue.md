# 0016. Composer list continue on Shift+Enter

- Status: accepted (with first implementation)
- Milestone: M2 Desktop workspace
- Issue: #174
- Related: DESIGN.md (composer / message shortcuts), spec 0009 (composer controls)

## Goal

When writing a Markdown list in the chat composer, Shift+Enter continues the next numbered, bulleted, or task item the way GitHub, Slack, and Notion do. Enter still sends.

## Problem

Shift+Enter only inserted a plain newline. Every list marker had to be typed by hand.

## User stories

- On a line that starts with an ordered marker (`1.` or `1)`) or a bullet (`-`, `*`, `+`) plus a space, Shift+Enter starts the next item with the next marker and the same indent.
- On a task marker such as `- [ ]` or `- [x]` (and `*` / `+` variants), Shift+Enter continues as an unchecked task with the same bullet.
- Shift+Enter on an empty item (marker only) removes the marker and ends the list; a further Shift+Enter is a plain newline.
- Shift+Enter in the middle of an item splits it; the second half keeps the next marker.
- Korean IME composition is not interrupted or double-inserted. One undo step restores the text from before that Shift+Enter.

## Scope

| In | Out |
| --- | --- |
| Shift+Enter continue / exit for ordered, bullet, and task markers in the composer textarea | Enter-to-send changes; rich-text / contenteditable composer |
| Preserve marker style (`1.` vs `1)`), bullet character, and leading indent | Auto-renumbering earlier items when splitting or deleting |
| IME `isComposing` guard; `execCommand('insertText')` / `delete` for a single undo step | Nested list indent/outdent shortcuts (Tab / Shift+Tab) |
| Pure list-edit helper with unit tests; composer component coverage | Paste rewriting into lists |

## Design

A pure helper reads the current line under a collapsed caret, parses a leading list marker, and returns a replace range:

- **Continue** (item has non-whitespace body): insert `\n` + next marker at the caret. Text after the caret stays on the new item.
- **Exit** (body empty or whitespace only): replace the marker line contents with `""`, leaving a blank line.
- **No match**: return `null`; the browser keeps its default newline.

The composer applies a non-null edit with `document.execCommand('insertText')` or `delete` so the platform undo stack records one step, falling back to a direct value write only when `execCommand` is unavailable (tests / older engines). `isComposing` still short-circuits the whole key handler, as for Enter-to-send.

## Test plan

- Unit: ordered / bullet / task continue, indent and delimiter preservation, mid-item split, empty exit, non-list and selection no-ops.
- Component: Shift+Enter continues a list without sending; empty item exits; `isComposing` leaves the value alone; `execCommand('insertText')` is used for continue; Enter still sends; paste unchanged.

## Open questions

None for this slice.
