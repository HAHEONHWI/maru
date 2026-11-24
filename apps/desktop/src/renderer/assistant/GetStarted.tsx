import { useState } from 'react'
import type { MaruServerStatus } from '../../shared/connection'
import { type GetStartedStep, type GetStartedStepId } from '../../shared/get-started'
import type { SetupPlaceApi } from '../../shared/setup'
import { Icon } from './icons'
import { PlaceDialog, type PlaceChoice } from './PlaceDialog'

type Action = {
  readonly label: string
  readonly primary?: boolean
  run(): void
}

type Props = {
  steps: readonly GetStartedStep[]
  status: MaruServerStatus
  /** Null outside the desktop app; a card then opens Connection settings. */
  placeApi: SetupPlaceApi | null
  onOpenConnection(): void
  onOpenAccount(): void
  onNewBot(): void
  onSkip(): void
}

const STATE_LABELS = { done: 'Done', current: 'Next', waiting: 'Later' } as const

const PLACES: readonly { choice: PlaceChoice; title: string; detail: string }[] = [
  {
    choice: 'local',
    title: 'This computer',
    detail: 'Good for trying Maru. Bots stop when this computer sleeps.',
  },
  {
    choice: 'ssh',
    title: 'Another computer I sign in to over ssh',
    detail: 'Recommended when a computer stays on.',
  },
  {
    choice: 'address',
    title: 'A computer that already runs Maru',
    detail: 'Pair with its address and a code.',
  },
]

function PlaceCards({ onPick }: { onPick(choice: PlaceChoice): void }) {
  return (
    <div className="place-cards" role="group" aria-label="Where Maru lives">
      {PLACES.map((place) => (
        <button
          key={place.choice}
          type="button"
          className="place-card"
          data-choice={place.choice}
          onClick={() => onPick(place.choice)}
        >
          <span className="place-card-title">{place.title}</span>
          <span className="place-card-detail">{place.detail}</span>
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
  const [choice, setChoice] = useState<PlaceChoice | null>(null)
  const waitingOnServer = status.kind === 'connecting' || status.kind === 'reconnecting'
  const actions: Record<GetStartedStepId, readonly Action[]> = {
    server: waitingOnServer ? [{ label: 'Open Connection settings', run: onOpenConnection }] : [],
    account: [{ label: 'Connect an account', primary: true, run: onOpenAccount }],
    bot: [{ label: 'Create your first bot', primary: true, run: onNewBot }],
  }

  return (
    <div className="conversation-empty get-started">
      <h2 className="page-title">Get started</h2>
      <p className="page-subtitle">Three steps to your first bot. Each one ticks off by itself.</p>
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
                <span className="sr-only">, {STATE_LABELS[step.state]}</span>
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
        Skip setup
      </button>
      {choice && placeApi ? (
        <PlaceDialog choice={choice} api={placeApi} onClose={() => setChoice(null)} />
      ) : null}
    </div>
  )
}
