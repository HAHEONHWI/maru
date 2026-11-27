import { GOOGLE_PERSONAL_CLIENT_URL } from '../../shared/google-workspace'
import { useT } from '../i18n'

export function GoogleClientGuide() {
  const t = useT()
  return (
    <section className="google-client-guide" aria-label={t('connectors.google.title')}>
      <h4 className="google-client-guide-title">{t('connectors.google.title')}</h4>
      <p className="google-client-guide-text">{t('connectors.google.intro')}</p>
      <ol className="google-client-guide-steps">
        <li>{t('connectors.google.step1')}</li>
        <li>{t('connectors.google.step2')}</li>
        <li>{t('connectors.google.step3')}</li>
      </ol>
      <a
        className="link-button google-client-guide-link"
        href={GOOGLE_PERSONAL_CLIENT_URL}
        target="_blank"
        rel="noreferrer"
      >
        {t('connectors.google.open')}
      </a>
      <p className="google-client-guide-text">{t('connectors.google.oneAccount')}</p>
    </section>
  )
}
