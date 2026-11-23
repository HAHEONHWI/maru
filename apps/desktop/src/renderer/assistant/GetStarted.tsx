import type { MaruServerStatus } from '../../shared/connection'
import { type GetStartedStep, type GetStartedStepId } from '../../shared/get-started'
import { Icon } from './icons'

type Action = {
  readonly label: string
  readonly primary?: boolean
  run(): void
}

type Props = {
  steps: readonly GetStartedStep[]
  status: MaruServerStatus
  onInstallServer(): void
  onOpenConnection(): void
  onOpenAccount(): void
  onNewBot(): void
  onSkip(): void
}

const STATE_LABELS = { done: 'Done', current: 'Next', waiting: 'Later' } as const

export function GetStarted({
  steps,
  status,
  onInstallServer,
  onOpenConnection,
  onOpenAccount,
  onNewBot,
  onSkip,
}: Props) {
  const waitingOnServer = status.kind === 'connecting' || status.kind === 'reconnecting'
  const actions: Record<GetStartedStepId, readonly Action[]> = {
    server: waitingOnServer
      ? [{ label: 'Open Connection settings', run: onOpenConnection }]
      : [
          { label: 'Install on this computer', primary: true, run: onInstallServer },
          { label: 'Pair with a server', run: onOpenConnection },
        ],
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
            {step.state === 'current' ? (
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
          </li>
        ))}
      </ol>
      <button type="button" className="link-button" onClick={onSkip}>
        Skip setup
      </button>
    </div>
  )
}
