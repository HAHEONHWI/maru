# 0015. Lucide for interface icons

- Status: accepted
- Date: 2026-11-24

## Context

The desktop app drew its own interface icons: 58 of them in `apps/desktop/src/renderer/assistant/icons.tsx`, on a 20 by 20 grid with a 1.5 stroke. They were drawn one at a time as screens were added, so weight, padding, and corner shape varied, and at 16 px they read smaller and thinner than the text beside them. Each new control needed a new drawing.

The owner compared the set side by side with two libraries, in the app's own toolbar, composer, pane header, and file chips:

- **Rune Icons** (Apache-2.0): 221 outline icons. It had no icon for 14 of the app's 56 interface icons (more, reply, zoom in and out, maximize and restore, wrench, key, smile, and five file kinds), so two drawing styles would have shared one toolbar. Its React package was at 0.1.
- **Lucide** (ISC): an icon for all 56, the same 24 by 24 grid and 2 stroke, long maintained, one module per icon.

## Decision

1. **Interface icons come from Lucide**, through `lucide-react`. Only the icons the app imports are bundled.
2. **The app keeps its own names.** `icons.tsx` maps each name (`sidebar`, `compose`, `filePdf`, …) to one Lucide icon, and `Icon` stays the only way a component draws one. No call site imports from `lucide-react`.
3. **A new icon is a new mapping**, not a new drawing.
4. **Three drawings stay**: the solid stop square, which Lucide has only as an outline, and the two provider marks, which are brand marks and not interface icons.

This amends the rule of [ADR 0004](0004-assistant-panel-renderer-dependencies.md) that a dependency is added only for a part that is hard to build well: a consistent icon set of this size is such a part.

## Consequences

- Icons are drawn on a 24 by 24 grid with a 2 stroke, so at the same pixel size they are a little larger and heavier than before.
- `THIRD_PARTY_NOTICES.md` lists `lucide-react`, including the Feather-derived icons' MIT notice.
- A Lucide major version may rename an icon. The mapping is one file, and a missing export fails the type check.
