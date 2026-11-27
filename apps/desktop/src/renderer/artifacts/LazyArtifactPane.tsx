import { lazy, Suspense } from 'react'
import type { PaneNode } from '../workspace/splitTree'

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
