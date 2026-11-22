import {
  clampUsage,
  isSubscriptionEngine,
  subscriptionEngineSpec,
  type SubscriptionProvider,
  type SubscriptionRingTone,
} from '../../shared/subscriptions'
import { Icon, type IconName } from './icons'

const RADIUS = 14
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

function providerIconName(provider: SubscriptionProvider): IconName {
  if (provider === 'chatgpt') return 'providerChatgpt'
  if (isSubscriptionEngine(provider)) return subscriptionEngineSpec(provider).icon ?? 'terminal'
  return 'providerApiKey'
}

export function ProviderRingAvatar({
  provider,
  tone,
  usage,
  size = 'md',
}: {
  provider: SubscriptionProvider
  tone: SubscriptionRingTone
  usage: number | null
  size?: 'sm' | 'md'
}) {
  const ratio = clampUsage(usage)
  const strokeDashoffset = ratio === null ? 0 : CIRCUMFERENCE * (1 - ratio)
  const iconSize = size === 'sm' ? 14 : 15

  return (
    <span
      className="subscription-avatar"
      data-size={size}
      data-tone={tone}
      data-ring-mode={ratio === null ? 'status' : 'usage'}
      aria-hidden="true"
    >
      <svg className="subscription-ring" viewBox="0 0 32 32" focusable="false">
        <circle className="subscription-ring-track" cx="16" cy="16" r={RADIUS} />
        <circle
          className="subscription-ring-arc"
          data-tone={tone}
          cx="16"
          cy="16"
          r={RADIUS}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={strokeDashoffset}
        />
      </svg>
      <span className="subscription-avatar-inner">
        <Icon name={providerIconName(provider)} size={iconSize} />
      </span>
    </span>
  )
}
