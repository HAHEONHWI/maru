import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const panelCss = read('./renderer/assistant/panel.css')
const workspaceCss = read('./renderer/workspace/workspace.css')

/**
 * Strip comments and collapse whitespace so selector/declaration checks stay
 * stable across formatting. Not a full CSS parser.
 */
function squash(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
}

function blockBody(css: string, selector: string): string {
  const squashed = squash(css)
  // Match an exact selector list (not a multi-selector that merely ends with it).
  const pattern = new RegExp(
    `(?:^|[}])\\s*(${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s*\\{`,
  )
  const match = pattern.exec(squashed)
  if (!match || match.index === undefined || match[1] === undefined) {
    throw new Error(`missing selector ${selector}`)
  }
  const from = match.index + match[0].length
  const end = squashed.indexOf('}', from)
  if (end < 0) throw new Error(`unclosed block for ${selector}`)
  return squashed.slice(from, end)
}

function hasDecl(body: string, property: string, value: string): boolean {
  return body.includes(`${property}: ${value}`)
}

describe('shell layout CSS contracts', () => {
  it('keeps the chat column scrollable inside a tiled pane', () => {
    const conversation = blockBody(panelCss, '.conversation')
    expect(hasDecl(conversation, 'min-height', '0')).toBe(true)
    expect(hasDecl(conversation, 'overflow', 'hidden')).toBe(true)

    const paneBody = blockBody(workspaceCss, '.workspace-pane-body')
    expect(hasDecl(paneBody, 'overflow', 'hidden')).toBe(true)

    const paneConversation = blockBody(workspaceCss, '.workspace-pane-body .conversation')
    expect(hasDecl(paneConversation, 'min-height', '0')).toBe(true)
  })

  it('marks macOS title bar control descendants as no-drag so the sidebar toggle receives clicks', () => {
    const squashed = squash(panelCss)
    expect(squashed).toContain(
      ".assistant[data-platform='darwin'] .titlebar button, .assistant[data-platform='darwin'] .titlebar button *, .assistant[data-platform='darwin'] .titlebar .context-chip, .assistant[data-platform='darwin'] .titlebar .context-chip * { -webkit-app-region: no-drag; }",
    )
    expect(squashed).toContain(
      ".assistant[data-platform='darwin'] .titlebar button .icon, .assistant[data-platform='darwin'] .titlebar .context-chip .icon { pointer-events: none; }",
    )
  })

  it('keeps message focus rings keyboard-only and subtle, never a full-block accent box', () => {
    const squashed = squash(panelCss)

    // Global accent :focus-visible must not be the only rule for .message — that
    // paints a bright blue rectangle around the whole bot reply while it streams.
    const messageFocus = blockBody(panelCss, '.message:focus')
    expect(hasDecl(messageFocus, 'outline', 'none')).toBe(true)

    const messageFocusVisible = blockBody(panelCss, '.message:focus-visible')
    expect(
      hasDecl(messageFocusVisible, 'outline', 'var(--hairline) solid var(--border-focus)'),
    ).toBe(true)
    expect(squashed).not.toMatch(
      /\.message:focus-visible\s*\{\s*outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--accent-line\)/,
    )
    // data-active is the roving tab stop only; no outline rule may key off it alone.
    expect(squashed).not.toMatch(/\.message\[data-active\]\s*\{[^}]*outline:/)
  })

  it('paints no outline on a streaming reply and keeps bubble padding', () => {
    const breathe = blockBody(panelCss, '@keyframes breathe')
    expect(breathe).not.toMatch(/box-shadow|outline|border/)

    for (const selector of [".bubble[data-streaming='true']", '.bubble[data-streaming]']) {
      expect(blockBody(panelCss, selector)).not.toMatch(/box-shadow|outline|border/)
    }

    const assistant = blockBody(panelCss, ".message[data-role='assistant'] .bubble")
    expect(hasDecl(assistant, 'padding', 'var(--space-1) 0')).toBe(true)
    const user = blockBody(panelCss, ".message[data-role='user'] .bubble")
    expect(hasDecl(user, 'padding', 'var(--space-2) var(--space-4)')).toBe(true)
  })

  it('shows a subtle pane focus ring only when the workspace has two or more panes', () => {
    const squashed = squash(workspaceCss)

    // Ungated accent outline on every focused pane would paint a blue line under
    // the title bar in the default single-chat layout.
    expect(squashed).not.toMatch(
      /\.workspace-pane\[data-focused\]:focus-within\s*\{\s*outline:\s*var\(--focus-ring-width\)\s+solid\s+var\(--accent-line\)/,
    )

    const multiPaneFocus = blockBody(
      workspaceCss,
      ".workspace[data-pane-count]:not([data-pane-count='1']) .workspace-pane[data-focused]:focus-within",
    )
    expect(hasDecl(multiPaneFocus, 'outline', 'var(--hairline) solid var(--border-focus)')).toBe(
      true,
    )
    expect(hasDecl(multiPaneFocus, 'outline-offset', 'calc(-1 * var(--hairline))')).toBe(true)

    // Popped-out single-pane windows never take a pane focus ring.
    expect(squashed).toContain('.workspace-popout .workspace-pane[data-focused]:focus-within')
    const popoutPane = blockBody(
      workspaceCss,
      [
        '.assistant[data-popout] .workspace-pane',
        '.assistant[data-popout] .workspace-pane[data-focused]:focus-within',
        '.workspace-popout .workspace-pane',
        '.workspace-popout .workspace-pane[data-focused]:focus-within',
      ].join(', '),
    )
    expect(hasDecl(popoutPane, 'outline', 'none')).toBe(true)
  })

  it('keeps the floating chat actions from covering the thread', () => {
    const band = blockBody(
      workspaceCss,
      ".workspace[data-pane-count='1'] .workspace-pane[data-kind='chat']:not([data-popped-out]) > .workspace-pane-body .conversation-main",
    )
    expect(
      hasDecl(
        band,
        'padding-top',
        'calc(var(--space-1) + var(--size-control-sm) + var(--space-1))',
      ),
    ).toBe(true)
  })

  it('floats the open right rail under the title bar and beside the chat', () => {
    const squashed = squash(panelCss)
    expect(squashed).toContain(
      "@media (max-width: 1100px) { .right-rail { position: absolute; top: var(--size-topbar); right: 0; bottom: 0; z-index: var(--z-rail); box-shadow: var(--shadow-lg); } .assistant[data-rail='open'] .workspace { margin-right: var(--right-rail-width); } }",
    )
  })

  it('collapses the redundant chat pane header title and border in single-pane mode', () => {
    const singleChatHeader = blockBody(
      workspaceCss,
      ".workspace[data-pane-count='1'] .workspace-pane[data-kind='chat']:not([data-popped-out]) > .pane-header",
    )
    expect(hasDecl(singleChatHeader, 'border-bottom', '0')).toBe(true)
    expect(hasDecl(singleChatHeader, 'background', 'transparent')).toBe(true)

    const singleChatMain = blockBody(
      workspaceCss,
      ".workspace[data-pane-count='1'] .workspace-pane[data-kind='chat']:not([data-popped-out]) > .pane-header .pane-header-main",
    )
    expect(hasDecl(singleChatMain, 'display', 'none')).toBe(true)
  })

  it("pads the sidebar scroller so the first bot's focus ring is not clipped in either layout", () => {
    const clearance = 'var(--focus-ring-clearance)'
    expect(blockBody(panelCss, '.sidebar-scroll')).toContain(`padding: ${clearance} `)
    expect(blockBody(panelCss, ".assistant[data-sidebar='collapsed'] .sidebar-scroll")).toContain(
      `padding: ${clearance} `,
    )
  })

  it('reserves a dedicated row below .thread-scroll for the scroll-to-bottom button', () => {
    const frame = blockBody(panelCss, '.thread-frame')
    expect(hasDecl(frame, 'display', 'flex')).toBe(true)
    expect(hasDecl(frame, 'flex-direction', 'column')).toBe(true)

    const scroller = blockBody(panelCss, '.thread-scroll')
    expect(hasDecl(scroller, 'flex', '1')).toBe(true)
    expect(hasDecl(scroller, 'min-height', '0')).toBe(true)
    expect(hasDecl(scroller, 'overflow-y', 'auto')).toBe(true)

    const bar = blockBody(panelCss, '.scroll-to-bottom-bar')
    expect(hasDecl(bar, 'flex-shrink', '0')).toBe(true)
    expect(bar).not.toMatch(/position:\s*(?:absolute|fixed)/)
    expect(bar).not.toMatch(/margin-top:\s*-/)

    const button = blockBody(panelCss, '.scroll-to-bottom')
    expect(hasDecl(button, 'position', 'relative')).toBe(true)
    expect(button).not.toMatch(/position:\s*(?:absolute|fixed)/)
    expect(button).not.toMatch(/margin-top:\s*-/)
  })

  it('keeps the tab list visible and prevents merged terminal actions from collapsing it to zero width', () => {
    const strip = blockBody(workspaceCss, '.workspace-tab-strip')
    expect(hasDecl(strip, 'min-width', '0')).toBe(true)
    expect(hasDecl(strip, 'overflow', 'hidden')).toBe(true)

    const list = blockBody(workspaceCss, '.workspace-tab-list')
    expect(list).toMatch(/min-width:\s*min\(/)

    const actions = blockBody(workspaceCss, '.workspace-tab-actions')
    expect(actions).not.toContain('flex: 1 0 auto')
    expect(hasDecl(actions, 'overflow', 'hidden')).toBe(true)
  })
})
