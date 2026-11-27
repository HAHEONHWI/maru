import { useState } from 'react'
import type { MaruServerStatus } from '../../shared/connection'
import { type GetStartedStep, type GetStartedStepId } from '../../shared/get-started'
import type { SetupPlaceApi } from '../../shared/setup'
import { Icon } from './icons'
import { PlaceDialog, type PlaceChoice } from './PlaceDialog'
import { useT, type MessageKey } from '../i18n'

type Action = {
  readonly label: string
  readonly primary?: boolean
  run(): void
}

type Props = {
  steps: readonly GetStartedStep[]
  status: MaruServerStatus
  placeApi: SetupPlaceApi | null
  onOpenConnection(): void
  onOpenAccount(): void
  onNewBot(): void
  onSkip(): void
}

const STATE_LABELS: Record<GetStartedStep['state'], MessageKey> = {
  done: 'sidebar.getStarted.state.done',
  current: 'sidebar.getStarted.state.current',
  waiting: 'sidebar.getStarted.state.waiting',
}

const PLACES: readonly { choice: PlaceChoice; title: MessageKey; detail: MessageKey }[] = [
  {
    choice: 'local',
    title: 'sidebar.getStarted.place.local',
    detail: 'sidebar.getStarted.place.localDetail',
  },
  {
    choice: 'ssh',
    title: 'sidebar.getStarted.place.ssh',
    detail: 'sidebar.getStarted.place.sshDetail',
  },
  {
    choice: 'address',
    title: 'sidebar.getStarted.place.address',
    detail: 'sidebar.getStarted.place.addressDetail',
  },
]

function PlaceCards({ onPick }: { onPick(choice: PlaceChoice): void }) {
  const t = useT()
  return (
    <div className="place-cards" role="group" aria-label={t('sidebar.getStarted.whereLabel')}>
      {PLACES.map((place) => (
        <button
          key={place.choice}
          type="button"
          className="place-card"
          data-choice={place.choice}
          onClick={() => onPick(place.choice)}
        >
          <span className="place-card-title">{t(place.title)}</span>
          <span className="place-card-detail">{t(place.detail)}</span>
        </button>
      ))}
    </div>
  )
}

export function GetStarted({
  steps,
  status,
  placeApi,
  onOpenConnection,
  onOpenAccount,
  onNewBot,
  onSkip,
}: Props) {
  const t = useT()
  const [choice, setChoice] = useState<PlaceChoice | null>(null)
  const waitingOnServer = status.kind === 'connecting' || status.kind === 'reconnecting'
  const actions: Record<GetStartedStepId, readonly Action[]> = {
    server: waitingOnServer
      ? [{ label: t('sidebar.getStarted.openConnection'), run: onOpenConnection }]
      : [],
    account: [{ label: t('sidebar.getStarted.connectAccount'), primary: true, run: onOpenAccount }],
    bot: [{ label: t('sidebar.getStarted.step.bot'), primary: true, run: onNewBot }],
  }

  return (
    <div className="conversation-empty get-started">
      <h2 className="page-title">{t('sidebar.getStarted.title')}</h2>
      <p className="page-subtitle">{t('sidebar.getStarted.subtitle')}</p>
      <ol className="get-started-steps">
        {steps.map((step, index) => (
          <li
            key={step.id}
            className="get-started-step"
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
          >
            <span className="get-started-mark" aria-hidden="true">
              {step.state === 'done' ? <Icon name="check" size={14} /> : String(index + 1)}
            </span>
            <div className="get-started-text">
              <span className="get-started-title">
                {step.title}
                <span className="sr-only">, {t(STATE_LABELS[step.state])}</span>
              </span>
              <span className="get-started-detail">{step.detail}</span>
            </div>
            {step.state === 'current' && actions[step.id].length > 0 ? (
              <div className="get-started-actions">
                {actions[step.id].map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    className="text-button"
                    data-variant={action.primary ? 'primary' : undefined}
                    onClick={action.run}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            ) : null}
            {step.id === 'server' && step.state === 'current' && !waitingOnServer ? (
              <PlaceCards
                onPick={(picked) => (placeApi ? setChoice(picked) : onOpenConnection())}
              />
            ) : null}
          </li>
        ))}
      </ol>
      <button type="button" className="link-button" onClick={onSkip}>
        {t('sidebar.getStarted.skip')}
      </button>
      {choice && placeApi ? (
        <PlaceDialog choice={choice} api={placeApi} onClose={() => setChoice(null)} />
      ) : null}
    </div>
  )
}
