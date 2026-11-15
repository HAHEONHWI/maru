import type { GhosttyTerminal } from './useGhosttyTerminal'

type TerminalScreenProps = Pick<
  GhosttyTerminal,
  'mount' | 'screenReader' | 'announcement' | 'background'
> & {
  readonly label: string
}

/** The terminal canvas, plus a live region while screen reader mode is on. */
export function TerminalScreen({
  mount,
  screenReader,
  announcement,
  background,
  label,
}: TerminalScreenProps) {
  return (
    <div className="runs-terminal-frame" style={{ background }}>
      <div ref={mount} className="runs-terminal-screen" role="group" aria-label={label} />
      {screenReader && (
        <div className="runs-visually-hidden" aria-live="polite">
          {announcement}
        </div>
      )}
    </div>
  )
}
