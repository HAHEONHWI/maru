import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const motionCss = readFileSync(new URL('./renderer/assistant/motion.css', import.meta.url), 'utf8')
const tokensCss = readFileSync(new URL('./renderer/assistant/tokens.css', import.meta.url), 'utf8')
const workTraceCss = readFileSync(
  new URL('./renderer/assistant/work-trace.css', import.meta.url),
  'utf8',
)

describe('motion system', () => {
  it('defines the shared duration and easing tokens', () => {
    for (const token of [
      '--duration-instant: 50ms',
      '--duration-fast: 0.1s',
      '--duration-normal: 0.15s',
      '--duration: var(--duration-normal)',
      '--duration-slow: 0.2s',
      '--duration-slower: 0.3s',
      '--duration-drawer: 0.5s',
      '--easing-sharp: cubic-bezier(0.165, 0.84, 0.44, 1)',
      '--easing-drawer: cubic-bezier(0.32, 0.72, 0, 1)',
      '--easing-standard: var(--easing-sharp)',
      '--easing-emphasized: var(--easing-drawer)',
      '--easing: var(--easing-sharp)',
    ]) {
      expect(tokensCss).toContain(token)
    }
  })

  it('disables non-essential motion under prefers-reduced-motion', () => {
    expect(motionCss).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/)
    expect(motionCss).toContain('animation-duration: 0.01ms !important')
    expect(motionCss).toContain('animation-iteration-count: 1 !important')
    expect(motionCss).toContain('transition-duration: 0.01ms !important')
    expect(motionCss).toContain(".work[data-run='running'] .work-toggle > span:first-child")
    expect(motionCss).toContain('background-image: none')
    expect(motionCss).not.toContain('work-live-thinking')
  })

  it('shimmers the working header and running steps while keeping reduced motion readable', () => {
    const rule = motionCss.slice(
      motionCss.indexOf(".work[data-run='running'] .work-toggle > span:first-child {"),
      motionCss.indexOf('.typing-row-dot {'),
    )
    expect(rule).toContain('animation: motion-shimmer 1.2s linear infinite')
    expect(rule).toContain(".step[data-status='running'] > .step-row > .step-title")
    expect(rule).toContain(".work-live-step[data-status='running'] > .step-title")
    expect(rule).toContain(
      '@media (prefers-reduced-motion: no-preference) and (forced-colors: none)',
    )
    expect(rule).toContain('animation: motion-shimmer 2.4s linear infinite')
    expect(rule).not.toContain("data-status='done'")
    expect(rule).toContain('@media (prefers-reduced-motion: reduce), (forced-colors: active)')
    expect(rule).toContain('font-weight: var(--weight-medium)')
    const reduced = motionCss.slice(motionCss.indexOf('@media (prefers-reduced-motion: reduce) {'))
    const header = reduced.slice(
      reduced.indexOf(".work[data-run='running'] .work-toggle > span:first-child {"),
      reduced.indexOf('.typing-row-dot {'),
    )
    expect(header).toContain('background-image: none')
    expect(header).toContain('color: var(--text-secondary)')
    expect(header).not.toContain('work-live')
  })

  it('covers the surfaces named in the motion spec', () => {
    for (const hook of [
      '.sidebar',
      ".menu[data-state='open']",
      ".menu[data-state='closed']",
      ".palette[data-state='open']",
      ".modal[data-state='open']",
      ".scrim[data-state='open']",
      '.message',
      'motion-shimmer',
      '.tabs::before',
      '--tab-index',
      '.connection-banner',
    ]) {
      expect(motionCss).toContain(hook)
    }
  })

  it('animates sidebar collapse and expand with existing tokens and skips the slide under reduced motion', () => {
    expect(motionCss).toMatch(
      /\.sidebar\s*\{[^}]*transition:\s*width\s+var\(--duration-slow\)\s+var\(--easing\)/,
    )
    expect(motionCss).toMatch(
      /\.sidebar-scroll,\s*\.sidebar-bottom\s*\{[^}]*transition:\s*padding\s+var\(--duration-slow\)\s+var\(--easing\)/,
    )
    expect(motionCss).toMatch(
      /\.assistant\[data-resizing='true'\]\s*\.sidebar[\s\S]*?transition:\s*none/,
    )
    const reduced = motionCss.slice(motionCss.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toMatch(/\.sidebar[\s\S]*?transition:\s*none\s*!important/)
  })

  it('ripples the typing dots left to right and holds them still under reduced motion', () => {
    expect(motionCss).toMatch(
      /\.typing-row-dot\s*\{[^}]*animation:\s*motion-dot-wave\s+[^;]*infinite/,
    )
    expect(motionCss).toMatch(
      /\.typing-row-dot:nth-child\(2\)\s*\{[^}]*animation-delay:\s*var\(--duration\)/,
    )
    expect(motionCss).toMatch(
      /\.typing-row-dot:nth-child\(3\)\s*\{[^}]*animation-delay:\s*calc\(2 \* var\(--duration\)\)/,
    )
    expect(motionCss).toMatch(/@keyframes motion-dot-wave\s*\{[\s\S]*?opacity:\s*0\.4/)
    const reduced = motionCss.slice(motionCss.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toMatch(/\.typing-row-dot\s*\{[^}]*animation:\s*none;[^}]*opacity:\s*1/)
  })

  it('scopes work trace motion to animated settings and running labels', () => {
    expect(workTraceCss).toContain("[data-state='closed']:not([hidden])")
    expect(workTraceCss).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(workTraceCss).toContain('--work-shimmer-peak: var(--ink-light)')
    expect(workTraceCss).toContain('animation: motion-work-shimmer 1.8s linear infinite')
    expect(workTraceCss).toContain('background-position: 135% 0')
    expect(workTraceCss).toContain(".step[data-status='running'] > .step-row:hover:not(:disabled)")
    const reduced = workTraceCss.slice(
      workTraceCss.indexOf('@media (prefers-reduced-motion: reduce), (forced-colors: active)'),
    )
    expect(reduced).toContain('animation: none')
    expect(reduced).toContain('transition-property: none')
  })

  it('shares the typing-dot wave and reduced-motion behavior with the jump button', () => {
    for (const suffix of ['', ':nth-child(2)', ':nth-child(3)']) {
      expect(motionCss).toContain(
        `.scroll-to-bottom-activity > span${suffix},\n.typing-row-dot${suffix}`,
      )
    }
    const reduced = motionCss.slice(motionCss.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain('.scroll-to-bottom-activity > span,\n  .typing-row-dot')
  })
})
