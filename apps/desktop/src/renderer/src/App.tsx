import { AssistantApp } from '../assistant/AssistantPanel'
import type { ResolvedEnvironment } from '../assistant/environment'

export function App({ environment }: { environment: ResolvedEnvironment }) {
  const { api, platform, versions, hasApprovals, connection, memory, workspaceLayout } = environment
  return (
    <AssistantApp
      api={api}
      platform={platform}
      versions={versions}
      hasApprovals={hasApprovals}
      connection={connection}
      memory={memory}
      workspaceLayout={workspaceLayout}
    />
  )
}
