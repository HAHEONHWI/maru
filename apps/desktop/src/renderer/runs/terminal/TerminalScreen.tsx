import { LinkMenu } from '../../links/LinkMenu'
import type { GhosttyTerminal } from './useGhosttyTerminal'

type TerminalScreenProps = Pick<
  GhosttyTerminal,
  'mount' | 'screenReader' | 'announcement' | 'background' | 'linkMenu'
> & {
  readonly label: string
}

export function TerminalScreen({
  mount,
  screenReader,
  announcement,
  background,
  linkMenu,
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
      {linkMenu && (
        <LinkMenu
          url={linkMenu.url}
          open
          anchor={linkMenu.anchor}
          onOpenChange={(open) => {
            if (!open) linkMenu.close()
          }}
        />
      )}
    </div>
  )
}
