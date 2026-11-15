# 0009. Sidebar and activity panel resize

- Status: accepted (with first implementation)
- Milestone: M1 (Grok Bot 대체)
- Issue: #68
- Related: [DESIGN.md](../../DESIGN.md), spec [0001](0001-assistant-panel.md)

## Goal

Let the user drag the inner edge of the left sidebar and the right Activity panel to set their widths, keep those widths across sessions, and keep collapse/open state independent of the remembered width.

## User stories

- I drag the right edge of the sidebar (or the left edge of the Activity panel) and the panel grows or shrinks without the layout stuttering.
- I move the focused separator with the arrow keys, and double-click resets that panel to its default width.
- I collapse the sidebar or close the Activity panel; when I open them again they return at the width I last chose.

## Scope

| In | Out |
| --- | --- |
| Accessible vertical separators on the sidebar and Activity panel inner edges | Persisting collapsed/open state (unchanged) |
| Min/max clamp, default reset, `localStorage` per panel | Nested splitters inside the conversation column |
| Pointer capture + `requestAnimationFrame` while dragging | New npm dependencies |

## Design

### Widths

| Panel | CSS token (default) | Min | Max | Storage key |
| --- | --- | --- | --- | --- |
| Sidebar (expanded) | `--sidebar-width` (`272px`) | `200px` | `420px` | `maru.sidebar-width` |
| Activity panel | `--right-rail-width` (`320px`) | `280px` | `560px` | `maru.right-rail-width` |

Collapsed sidebar still uses `--sidebar-rail-width`. Closing the Activity panel removes it from the layout; the stored width is unchanged.

### Separator

Each handle is a focusable control with `role="separator"`, `aria-orientation="vertical"`, and `aria-valuenow` / `aria-valuemin` / `aria-valuemax` in pixels. Arrow keys move the edge by 10 px (clamped). Double-click restores the default. Pointer down captures the pointer; move updates run on animation frames; pointer up clears capture.

The sidebar handle sits on its trailing edge and grows with pointer X. The Activity panel handle sits on its leading edge and grows as pointer X decreases. While either handle is dragging, `.assistant` sets `data-resizing` so width transitions are off.

### UI

Visual language matches [DESIGN.md](../../DESIGN.md): a thin hit target on the existing hairline, accent-line feedback on hover, focus, and drag. No extra chrome beyond that.

## Test plan

- Clamp rejects values below min and above max; invalid storage falls back to the default.
- Saving a width writes the storage key; loading reads it back.
- Keyboard arrows change `aria-valuenow`; double-click / reset returns the default.

## Open questions

None for M1.
