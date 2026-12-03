import { useSyncExternalStore } from 'react'
import { useT } from '../i18n'
import { Icon } from './icons'
import { dismissToast, listToasts, subscribeToasts, type Toast } from './toasts'

export function ToastHost({ placement }: { placement?: Toast['placement'] }) {
  const t = useT()
  const toasts = useSyncExternalStore(subscribeToasts, listToasts, listToasts).filter(
    (toast) => toast.placement === placement,
  )
  if (toasts.length === 0) return null
  return (
    <div
      className="toast-host"
      data-placement={placement}
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="toast"
          role={toast.tone === 'error' ? 'alert' : 'status'}
          data-tone={toast.tone}
          data-dismissing={toast.dismissing}
          aria-hidden={toast.dismissing}
          inert={toast.dismissing}
        >
          {toast.icon && <Icon name={toast.icon} size={12} />}
          <p className="toast-message">{toast.message}</p>
          {placement && !toast.action && (
            <button
              type="button"
              className="icon-button toast-close"
              aria-label={t('composer.toast.dismiss')}
              onClick={() => dismissToast(toast.id)}
            >
              <Icon name="close" size={12} />
            </button>
          )}
          {(!placement || toast.action) && (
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
              {toast.secondaryAction && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    const action = toast.secondaryAction
                    dismissToast(toast.id)
                    action?.run()
                  }}
                >
                  {toast.secondaryAction.label}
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
          )}
        </div>
      ))}
    </div>
  )
}
