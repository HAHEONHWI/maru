import { lazy, Suspense } from 'react'
import type { PaneNode } from '../workspace/splitTree'

// The document editor (CodeMirror, Lezer, Yjs bindings) loads with the first artifact pane, not at startup.
const ArtifactPane = lazy(() =>
  import('./ArtifactPane').then((mod) => ({ default: mod.ArtifactPaneContent })),
)

export function LazyArtifactPaneContent({ pane }: { pane: PaneNode }) {
  return (
    <Suspense fallback={null}>
      <ArtifactPane pane={pane} />
    </Suspense>
  )
}
