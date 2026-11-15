# 0004. Assistant panel renderer dependencies

- Status: accepted
- Date: 2026-11-15

## Context

The M1 assistant panel (spec 0001) renders agent replies as Markdown with syntax-highlighted code blocks. Replies come from the Gateway and may contain HTML, links, and instructions that the panel must not execute (spec 0001, security). The panel also needs component tests that drive the DOM, and the desktop package has no DOM test environment yet (ADR 0003).

## Decision

1. **Markdown:** `react-markdown` with `remark-gfm` for tables, task lists, and strikethrough. Raw HTML stays escaped: the panel never adds `rehype-raw`, and links render as plain anchors that the main process opens externally.
2. **Code highlighting:** `rehype-highlight`, which runs `highlight.js` through `lowlight` on the syntax tree. The panel ships its own token colors in its design tokens instead of a `highlight.js` theme stylesheet.
3. **Component tests:** `jsdom` and `@testing-library/react` as dev dependencies. Component test files opt in with a `// @vitest-environment jsdom` docblock, so other tests keep the default Node environment.

## Consequences

- Reply rendering produces React elements, never `innerHTML`, so the renderer CSP needs no change.
- `lowlight` bundles the common `highlight.js` languages. In the unminified renderer build, highlighting adds about 310 kB (1.25 MB without it, 1.56 MB with it). Trimming languages is a later optimization.
- Links in replies open with `target="_blank"`, so the main process window-open handler opens `https` URLs in the browser and denies everything else.
- New component tests need the jsdom docblock. The desktop package still runs Vitest without a configuration file.
