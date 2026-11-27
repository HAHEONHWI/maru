import * as Tooltip from '@radix-ui/react-tooltip'
import { useState } from 'react'
import {
  formatUsagePercent,
  subscriptionAriaLabel,
  type SubscriptionAccountGroup,
} from '../../shared/subscriptions'
import { useT } from '../i18n'
import { usePortalContainer } from './context'
import { formatUsageWindow } from './format'
import { Icon } from './icons'
import { ProviderRingAvatar } from './ProviderRingAvatar'
import type { RosterLayout } from './rosterLayout'
import { useSubscriptions } from './useSubscriptions'

const RAIL_MAX_VISIBLE = 3

function SubscriptionTooltip({ group }: { group: SubscriptionAccountGroup }) {
  useT()
  const [now] = useState(() => Date.now())
  const usage =
    group.usage === null || group.usageResetsAt === null
      ? formatUsagePercent(group.usage)
      : formatUsageWindow(group.usage * 100, group.usageResetsAt, now)
  const showProvider =
    group.label.toLowerCase() !== group.providerLabel.toLowerCase() &&
    !group.label.toLowerCase().includes(group.providerLabel.toLowerCase())

  return (
    <div className="subscription-tooltip-body">
      <div className="subscription-tooltip-head">
        <span className="subscription-tooltip-title">{group.label}</span>
        {showProvider && (
          <span className="subscription-tooltip-provider">{group.providerLabel}</span>
        )}
      </div>
      <div className="subscription-tooltip-summary" data-tone={group.tone}>
        {usage ? `${group.statusLabel} · ${usage}` : group.statusLabel}
      </div>
      <ul className="subscription-tooltip-devices">
        {group.devices.map((device) => (
          <li
            key={`${device.serverId}:${device.accountId}`}
            className="subscription-tooltip-device"
          >
            <span className="subscription-tooltip-device-name">{device.deviceName}</span>
            <span className="subscription-tooltip-device-state" data-tone={device.tone}>
              {device.statusLabel}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SubscriptionRailButton({
  group,
  compact,
  onOpen,
}: {
  group: SubscriptionAccountGroup
  compact: boolean
  onOpen(): void
}) {
  useT()
  const container = usePortalContainer()

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className="subscription-rail-item"
          data-tone={group.tone}
          aria-label={subscriptionAriaLabel(group)}
          onClick={onOpen}
        >
          <ProviderRingAvatar
            provider={group.provider}
            tone={group.tone}
            usage={group.usage}
            size={compact ? 'sm' : 'md'}
          />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Content
          className="tooltip subscription-tooltip"
          side="right"
          sideOffset={8}
          collisionPadding={8}
        >
          <SubscriptionTooltip group={group} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function SubscriptionsRail({
  layout,
  onOpenSubscriptions,
}: {
  layout: RosterLayout
  onOpenSubscriptions(): void
}) {
  const t = useT()
  const { snapshot, available } = useSubscriptions()
  const container = usePortalContainer()
  if (!available) return null

  const compact = layout === 'rail'
  const accounts = snapshot.accounts

  if (accounts.length === 0) {
    return (
      <div
        className="subscriptions-rail"
        data-layout={layout}
        role="region"
        aria-label={t('models.subs.title')}
      >
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <button
              type="button"
              className={
                compact
                  ? 'subscription-rail-item subscription-rail-empty'
                  : 'subscriptions-empty-row'
              }
              aria-label={t('models.subs.railEmpty')}
              onClick={onOpenSubscriptions}
            >
              <span className="subscription-empty-ring" aria-hidden="true">
                <Icon name="plus" size={14} />
              </span>
              {!compact && <span className="subscriptions-empty-text">{t('models.subs.add')}</span>}
            </button>
          </Tooltip.Trigger>
          <Tooltip.Portal container={container}>
            <Tooltip.Content className="tooltip" side="right" sideOffset={8} collisionPadding={8}>
              {t('models.subs.railEmptyTooltip')}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </div>
    )
  }

  const visible = compact ? accounts.slice(0, RAIL_MAX_VISIBLE) : accounts
  const overflow = compact ? accounts.slice(RAIL_MAX_VISIBLE) : []

  return (
    <div
      className="subscriptions-rail"
      data-layout={layout}
      role="region"
      aria-label={t('models.subs.title')}
    >
      <div className="subscriptions-rail-list">
        {visible.map((group) => (
          <SubscriptionRailButton
            key={group.key}
            group={group}
            compact={compact}
            onOpen={onOpenSubscriptions}
          />
        ))}
        {overflow.length > 0 && (
          <Tooltip.Root>
            <Tooltip.Trigger asChild>
              <button
                type="button"
                className="subscription-rail-item subscription-rail-more"
                aria-label={t('models.subs.more', { count: overflow.length })}
                onClick={onOpenSubscriptions}
              >
                +{String(overflow.length)}
              </button>
            </Tooltip.Trigger>
            <Tooltip.Portal container={container}>
              <Tooltip.Content className="tooltip" side="right" sideOffset={8} collisionPadding={8}>
                {overflow.map((group) => `${group.label} (${group.statusLabel})`).join(' · ')}
              </Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        )}
      </div>
    </div>
  )
}
