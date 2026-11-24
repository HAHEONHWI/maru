import { PROVIDER_MARK_PATHS, type ProviderMarkId } from './provider-mark-paths'

export function ProviderMark({ id }: { id: ProviderMarkId }) {
  return (
    <svg className="models-mark" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d={PROVIDER_MARK_PATHS[id]} />
    </svg>
  )
}
