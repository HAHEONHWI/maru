/**
 * How hard a pane should work (issue #123 / spec 0013 lean multi-pane).
 * Foreground = focused and on screen. Background = on screen but not focused.
 * Suspended = hidden by maximize, off-screen, or the document is hidden.
 */

export type PaneActivity = 'foreground' | 'background' | 'suspended'

/** Ghostty in-memory scrollback lines. Live history stays in tmux. */
export const TERMINAL_SCROLLBACK_LINES: Record<PaneActivity, number> = {
  foreground: 2_000,
  background: 500,
  suspended: 120,
}

/** Coalesce pty → terminal writes for visible but unfocused panes. */
export const BACKGROUND_WRITE_INTERVAL_MS = 100

/**
 * While suspended, keep at most this much pending output. On resume after a
 * trim, the terminal reattaches so the screen matches tmux again.
 */
export const SUSPENDED_OUTPUT_CAP_BYTES = 64 * 1024

export type PaneActivityInput = {
  readonly documentHidden: boolean
  /** False when another pane is maximized over this one, or the slot is off-screen. */
  readonly paneVisible: boolean
  readonly focused: boolean
}

export function resolvePaneActivity(input: PaneActivityInput): PaneActivity {
  if (input.documentHidden || !input.paneVisible) return 'suspended'
  if (!input.focused) return 'background'
  return 'foreground'
}

/** When set, every pane stays foreground so measure-memory can sample a "before" cost. */
export const DISABLE_PANE_LEAN_FLAG = '__MARU_DISABLE_PANE_LEAN__'

export function paneLeanDisabled(
  global: { readonly [DISABLE_PANE_LEAN_FLAG]?: boolean } = globalThis as {
    readonly [DISABLE_PANE_LEAN_FLAG]?: boolean
  },
): boolean {
  return global[DISABLE_PANE_LEAN_FLAG] === true
}

export function resolvePaneActivityForRuntime(
  input: PaneActivityInput,
  global?: { readonly [DISABLE_PANE_LEAN_FLAG]?: boolean },
): PaneActivity {
  if (paneLeanDisabled(global)) return 'foreground'
  return resolvePaneActivity(input)
}

/**
 * Reference layout for the #123 budget (issue body + owner ask):
 * one chat, six terminal/run panes, two browser panes, one popped-out window.
 */
export const LEAN_PANE_REFERENCE_LAYOUT = {
  chat: 1,
  terminalOrRun: 6,
  browser: 2,
  poppedOutWindows: 1,
} as const

/**
 * Working-set budget on Linux xvfb with the reference layout idle after paint.
 * Derived from #106 idle (~555 MB) plus per-pane headroom; the PR records
 * measured before/after against this ceiling.
 */
export const LEAN_PANE_MEMORY_BUDGET_MB = {
  /** Default single-chat layout must stay near the #106 after number. */
  defaultLayoutTotal: 580,
  /** Reference many-pane layout, idle (no flood of pty output). */
  referenceLayoutTotal: 1_200,
  /** Idle CPU across all Electron helpers with suspended hidden panes. */
  referenceIdleCpuPercent: 8,
} as const
