import { useState } from 'react'
import { deviceActionInput } from '../../shared/provider-rows'
import {
  signInRowView,
  type SubscriptionDeviceState,
  type SubscriptionsApi,
} from '../../shared/subscriptions'
import { useT } from '../i18n'
import './models-page.css'

export function SignInStrip({
  device,
  api,
}: {
  device: SubscriptionDeviceState
  api: SubscriptionsApi
}) {
  const t = useT()
  const view = signInRowView(device.signIn?.phase ?? null)
  const input = deviceActionInput(device)
  const [code, setCode] = useState('')
  return (
    <div className="models-signin">
      <span>{view.text}</span>
      {view.url ? (
        <a className="link-button" href={view.url} target="_blank" rel="noreferrer">
          {t('models.openPage')}
        </a>
      ) : null}
      {view.code ? <span>{view.code}</span> : null}
      {view.panel === 'code' ? (
        <form
          className="models-signin-form"
          onSubmit={(event) => {
            event.preventDefault()
            void api.submitCode({ ...input, code })
          }}
        >
          <input
            aria-label={t('models.signInCodeFor', { device: device.deviceName })}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit">{t('common.continue')}</button>
        </form>
      ) : null}
      <button type="button" onClick={() => void api.cancel(input)}>
        {t('common.cancel')}
      </button>
    </div>
  )
}
