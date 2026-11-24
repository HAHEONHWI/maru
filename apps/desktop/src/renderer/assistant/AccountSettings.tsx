import { ModelFallbackSettings } from './ModelFallbackSettings'
import { SubscriptionsSettings } from './SubscriptionsSettings'
import { TaskModelsSettings } from './TaskModelsSettings'

export function AccountSettings({ onOpenConnection }: { onOpenConnection?(): void } = {}) {
  return (
    <>
      <p className="settings-lede">Shared across all bots. Every bot uses these model accounts.</p>
      <SubscriptionsSettings onOpenConnection={onOpenConnection} />
      <ModelFallbackSettings />
      <TaskModelsSettings />
    </>
  )
}
