import type { FeatureMissing, HandoffRoute, RoutePart, RoutePartState } from '@chaeyn/maru-protocol'
import { useState } from 'react'
import type { HandoffApi, HandoffResult } from '../../shared/handoff'
import { UpdateNeeded } from '../update/UpdateNeeded'
import { useServerFeature } from '../update/useServerFeature'
import { useT, type MessageKey } from '../i18n'
import { getHandoffApi } from './handoffClient'
import { showToast } from './toasts'
import './handoff-route.css'

const LINE: Record<RoutePartState, MessageKey> = {
  offered: 'chat.handoff.fits',
  handed: 'chat.handoff.handed',
  kept: 'chat.handoff.kept',
  undone: 'chat.handoff.undone',
}

type Answered = { readonly from: string; readonly route: HandoffRoute }

export function HandoffRouteRow({ id, route }: { id: string; route: HandoffRoute }) {
  const t = useT()
  const feature = useServerFeature('handoff.answer')
  const [answered, setAnswered] = useState<Answered | null>(null)
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState<FeatureMissing | null>(null)
  const routeKey = JSON.stringify(route)
  const shown = answered?.from === routeKey ? answered.route : route
  const api = getHandoffApi()
  const live = feature.kind === 'ready' && api !== null

  const act = async (work: (api: HandoffApi) => Promise<HandoffResult<HandoffRoute>>) => {
    if (!api || busy) return
    setBusy(true)
    const result = await work(api)
    setBusy(false)
    if (result.ok) setAnswered({ from: routeKey, route: result.value })
    else if (result.code === 'outdated') setMissing(result.missing)
    else showToast(t('chat.handoff.couldnt', { error: result.error }), undefined, { tone: 'error' })
  }
  const line = (part: RoutePart) =>
    t(LINE[part.state], { name: part.name, reason: part.reason || part.topic, topic: part.topic })
  const notice = missing && <UpdateNeeded missing={missing} />

  if (shown.mode === 'ask' && shown.parts.some((part) => part.state === 'offered')) {
    return (
      <article className="handoff-route" data-message-id={id} aria-label={t('chat.handoff.label')}>
        {shown.parts.map((part, index) => (
          <p key={`${part.bot}-${index}`} className="handoff-route-line">
            {line(part)}
          </p>
        ))}
        {live && (
          <div className="handoff-route-actions">
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void act((api) => api.answer(shown.message, 'keep'))}
            >
              {t('chat.handoff.keepHere')}
            </button>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={busy}
              onClick={() => void act((api) => api.answer(shown.message, 'hand'))}
            >
              {t('chat.handoff.handOver')}
            </button>
          </div>
        )}
        {notice}
      </article>
    )
  }

  return (
    <div className="system-line system-line-handoff" data-message-id={id}>
      {shown.parts.map((part, index) => (
        <p key={`${part.bot}-${index}`}>
          <span>{line(part)}</span>
          {live && shown.mode === 'auto' && part.state === 'handed' && part.replied !== true && (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() => void act((api) => api.undo(shown.message, part.bot))}
            >
              {t('chat.handoff.undo')}
            </button>
          )}
        </p>
      ))}
      {notice}
    </div>
  )
}
