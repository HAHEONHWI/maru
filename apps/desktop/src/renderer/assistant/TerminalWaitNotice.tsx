import type { ReactNode } from 'react'
import { useT } from '../i18n'

export function TerminalWaitNotice(): ReactNode {
  const t = useT()
  return (
    <div className="terminal-wait-notice" role="status" data-testid="terminal-wait-notice">
      <span className="terminal-wait-notice-title">{t('composer.terminalWait.title')}</span>
      <span className="message-queue-hint">{t('composer.terminalWait.hint')}</span>
    </div>
  )
}
