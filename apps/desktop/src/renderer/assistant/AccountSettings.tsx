import { ChatModelSettings } from './ChatModelSettings'
import { ModelCatalog } from './ModelCatalog'
import { ModelFallbackSettings } from './ModelFallbackSettings'
import { ModelsProviders } from './ModelsProviders'
import { TaskModelsSettings } from './TaskModelsSettings'

export function AccountSettings({ onOpenConnection }: { onOpenConnection?(): void } = {}) {
  return (
    <>
      <p className="settings-lede">Shared across all bots. Every bot uses these model accounts.</p>
      <ModelsProviders onOpenConnection={onOpenConnection} />
      <ModelCatalog />
      <ChatModelSettings />
      <ModelFallbackSettings />
      <TaskModelsSettings />
    </>
  )
}
