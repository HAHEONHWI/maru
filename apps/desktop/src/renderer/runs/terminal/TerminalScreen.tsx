import { LinkMenu } from '../../links/LinkMenu'
import type { GhosttyTerminal } from './useGhosttyTerminal'
import { useInheritedCssZoom } from './zoomContext'

type TerminalScreenProps = Pick<
  GhosttyTerminal,
  'mount' | 'screenReader' | 'announcement' | 'background' | 'linkMenu' | 'dropStatus'
> & {
  readonly label: string
}

export function TerminalScreen({
  mount,
  screenReader,
  announcement,
  background,
  linkMenu,
  dropStatus,
  label,
}: TerminalScreenProps) {
  const inherited = useInheritedCssZoom()
  return (
    <div className="runs-terminal-frame" style={{ background }}>
      <div
        ref={mount}
        className="runs-terminal-screen"
        style={inherited === 1 ? undefined : { zoom: 1 / inherited }}
        role="group"
        aria-label={label}
      />
      {dropStatus && (
        <p className="runs-terminal-drop" role="status">
          {dropStatus}
        </p>
      )}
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
