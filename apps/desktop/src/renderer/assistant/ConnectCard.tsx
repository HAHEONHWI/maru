import { useState } from 'react'
import type { ConnectCard as ConnectCardData, Message } from '../../shared/assistant'
import type {
  ServerConnection,
  ServerConnector,
  ServerConnectorsApi,
  ServerConnectorsSnapshot,
} from '../../shared/server-connectors'
import { t as translate, useT, type MessageKey } from '../i18n'
import { StatusLine } from './connectorStatus'
import { resultNotice, type Notice } from './connectorView'
import { SignInForm, type SignInTarget } from './ConnectorsSettings'
import { Icon } from './icons'
import { useServerConnectors, useServerConnectorsApi } from './useServerConnectors'

type Step =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'choose'; connectors: readonly ServerConnector[] }
  | { kind: 'form'; connector: ServerConnector; target: SignInTarget }

const REASON: Record<ConnectCardData['reason'], MessageKey> = {
  install: 'connectors.install',
  'sign-in': 'connectors.signIn',
  permission: 'connectors.card.permission',
}

function listed(snapshot: ServerConnectorsSnapshot): readonly ServerConnector[] {
  return snapshot.state === 'ready' || snapshot.state === 'offline'
    ? (snapshot.connectors ?? [])
    : []
}

function addressOf(card: ConnectCardData): string {
  const name = card.connector ?? card.plugin ?? translate('connectors.card.fallbackAddress')
  return card.label ? `${name}/${card.label}` : name
}

function connectionOf(
  card: ConnectCardData,
  connector: ServerConnector | undefined,
): ServerConnection | undefined {
  if (!connector) return undefined
  if (card.label) return connector.connections.find((item) => item.label === card.label)
  return connector.connections.find((item) => item.state !== 'connected')
}

function lede(card: ConnectCardData, connection: ServerConnection | undefined): string {
  if (card.reason === 'install') {
    return translate('connectors.card.ledeInstall')
  }
  if (card.reason === 'permission') {
    const missing = connection?.detail ?? connection?.lastError
    return missing
      ? translate('connectors.card.ledeRefused', { missing })
      : translate('connectors.card.ledeRefusedPermission')
  }
  return translate('connectors.card.ledeSignIn')
}

function labelFor(card: ConnectCardData, connector: ServerConnector): string | null {
  if (card.label) return card.label
  const waiting = connector.connections.find((item) => item.state !== 'connected')
  if (waiting) return waiting.label
  return connector.connections.length === 0 ? 'default' : null
}

export function ConnectCard({ message, card }: { message: Message; card: ConnectCardData }) {
  const t = useT()
  const api = useServerConnectorsApi()
  const snapshot = useServerConnectors(api)
  const connectors = listed(snapshot)
  const connector = card.connector
    ? connectors.find((item) => item.id === card.connector)
    : connectors.find((item) => item.plugin !== null && item.plugin === card.plugin)
  const connection = connectionOf(card, connector)
  const title =
    connector?.title ?? card.connector ?? card.plugin ?? t('connectors.card.fallbackTitle')
  const address = addressOf(card)

  if (card.connected) {
    return (
      <article
        className="connect-card"
        data-message-id={message.id}
        data-state="connected"
        aria-label={t('connectors.card.connectedName', { name: title })}
      >
        <header className="connect-card-head">
          <span className="connect-card-icon" data-tone="ok" aria-hidden="true">
            <Icon name="check" size={14} />
          </span>
          <span className="connect-card-title">{t('connectors.state.connected')}</span>
          <span className="connect-card-address">{address}</span>
        </header>
      </article>
    )
  }

  return (
    <article
      className="connect-card"
      data-message-id={message.id}
      data-reason={card.reason}
      aria-label={message.text || t('connectors.card.connectName', { name: title })}
    >
      <header className="connect-card-head">
        <span className="connect-card-icon" aria-hidden="true">
          <Icon name={card.reason === 'permission' ? 'shield' : 'bolt'} size={14} />
        </span>
        <span className="connect-card-title">
          {message.text || t('connectors.card.connectName', { name: title })}
        </span>
        <span className="connect-card-reason">{t(REASON[card.reason])}</span>
      </header>
      <p className="connect-card-lede">{lede(card, connection)}</p>
      <span className="connect-card-address">{address}</span>
      {api && snapshot.state !== 'off' ? (
        <ConnectFlow api={api} card={card} connectors={connectors} title={title} />
      ) : (
        <StatusLine notice={{ tone: 'muted', text: t('connectors.card.pairFirst') }} />
      )}
    </article>
  )
}

function ConnectFlow({
  api,
  card,
  connectors,
  title,
}: {
  api: ServerConnectorsApi
  card: ConnectCardData
  connectors: readonly ServerConnector[]
  title: string
}) {
  const t = useT()
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [notice, setNotice] = useState<Notice | null>(null)

  const fresh = async (): Promise<readonly ServerConnector[]> => listed(await api.snapshot())

  const candidates = async (): Promise<readonly ServerConnector[] | null> => {
    const match = (list: readonly ServerConnector[]) =>
      card.connector
        ? list.filter((item) => item.id === card.connector)
        : list.filter((item) => item.plugin !== null && item.plugin === card.plugin)
    const found = match(connectors)
    if (found.length > 0 || card.plugin === null) return found
    setStep({ kind: 'busy', text: t('connectors.installingName', { name: card.plugin }) })
    const installed = await api.install(card.plugin)
    if (!installed.ok) {
      setStep({ kind: 'idle' })
      setNotice(resultNotice(installed))
      return null
    }
    return match(await fresh())
  }

  const signIn = async (target: ServerConnector) => {
    const label = labelFor(card, target)
    const existing = label
      ? (target.connections.find((item) => item.label === label) ?? null)
      : null
    if (label === null || target.auth === 'key') {
      setStep({
        kind: 'form',
        connector: target,
        target: { connection: existing, ...(label ? { label } : {}) },
      })
      return
    }
    setStep({
      kind: 'busy',
      text:
        target.auth === 'oauth'
          ? t('connectors.finishSignIn', { name: target.title })
          : t('connectors.card.connectingAddress', { address: `${target.id}/${label}` }),
    })
    const result = await api.connect({
      connector: target.id,
      label,
      ...(existing ? { connection: existing.id } : {}),
    })
    if (!result.ok && result.needsClient) {
      setStep({
        kind: 'form',
        connector: target,
        target: { connection: existing, label, ownApp: true },
      })
      setNotice(resultNotice(result))
      return
    }
    setStep({ kind: 'idle' })
    setNotice(resultNotice(result))
  }

  const start = async () => {
    setNotice(null)
    const found = await candidates()
    if (found === null) return
    const [only] = found
    if (!only) {
      setStep({ kind: 'idle' })
      setNotice({
        tone: 'error',
        text: t('connectors.card.notOnServer', { address: addressOf(card) }),
      })
      return
    }
    if (found.length > 1) {
      setStep({ kind: 'choose', connectors: found })
      return
    }
    await signIn(only)
  }

  const cancel = () => {
    void api.cancel()
    setStep({ kind: 'idle' })
  }

  if (step.kind === 'form') {
    return (
      <div className="connect-card-form">
        <SignInForm
          api={api}
          connector={step.connector}
          target={step.target}
          disabled={false}
          onDone={(done) => {
            setStep({ kind: 'idle' })
            setNotice(done)
          }}
        />
      </div>
    )
  }

  return (
    <>
      {step.kind === 'choose' ? (
        <div
          className="connect-card-actions"
          role="group"
          aria-label={t('connectors.card.chooseConnector', { name: title })}
        >
          {step.connectors.map((item) => (
            <button
              key={item.id}
              type="button"
              className="text-button"
              onClick={() => void signIn(item)}
            >
              {item.title}
            </button>
          ))}
          <button type="button" className="text-button" onClick={() => setStep({ kind: 'idle' })}>
            {t('common.cancel')}
          </button>
        </div>
      ) : (
        <div className="connect-card-actions">
          {step.kind === 'busy' && (
            <button type="button" className="text-button" onClick={cancel}>
              {t('common.cancel')}
            </button>
          )}
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={step.kind === 'busy'}
            onClick={() => void start()}
          >
            {step.kind === 'busy' ? t('connectors.connecting') : t('common.connect')}
          </button>
        </div>
      )}
      {step.kind === 'busy' ? (
        <StatusLine notice={{ tone: 'pending', text: step.text }} />
      ) : (
        notice && <StatusLine notice={notice} />
      )}
    </>
  )
}
