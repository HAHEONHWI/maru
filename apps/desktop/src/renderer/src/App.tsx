import { AssistantApp } from '../assistant/AssistantPanel'
import type { ResolvedEnvironment } from '../assistant/environment'

export function App({ environment }: { environment: ResolvedEnvironment }) {
  return <AssistantApp {...environment} />
}
