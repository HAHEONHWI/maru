import { useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { dismissToast, listToasts, subscribeToasts } from './toasts'

export function ToastHost() {
  const t = useT()
  const toasts = useSyncExternalStore(subscribeToasts, listToasts, listToasts)
  if (toasts.length === 0) return null
  return (
    <div className="toast-host" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast" role="status">
          <p className="toast-message">{toast.message}</p>
          <div className="toast-actions">
            {toast.action && (
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                onClick={() => {
                  const action = toast.action
                  dismissToast(toast.id)
                  action?.run()
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              className="text-button"
              aria-label={t('composer.toast.dismiss')}
              onClick={() => dismissToast(toast.id)}
            >
              {t('composer.toast.dismiss')}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
