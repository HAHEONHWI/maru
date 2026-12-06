import { useT } from '../../i18n'

export function playableType(mimeType: string): string {
  const base = (mimeType.split(';')[0] ?? '').trim().toLowerCase()
  return /^(?:image|audio|video)\//.test(base) ? base : ''
}

export function ImageView({ url, name }: { url: string; name: string }) {
  return (
    <div className="file-image">
      <img src={url} alt={name} draggable={false} />
    </div>
  )
}

export function MediaView({
  kind,
  url,
  name,
  onError,
}: {
  kind: 'audio' | 'video'
  url: string
  name: string
  onError(): void
}) {
  const t = useT()
  const label = t(kind === 'audio' ? 'artifacts.file.audioLabel' : 'artifacts.file.videoLabel', {
    name,
  })
  return (
    <div className="file-media" data-kind={kind}>
      {kind === 'audio' ? (
        // oxlint-disable-next-line jsx-a11y/media-has-caption
        <audio
          className="file-media-audio"
          src={url}
          controls
          aria-label={label}
          onError={onError}
        />
      ) : (
        // oxlint-disable-next-line jsx-a11y/media-has-caption
        <video
          className="file-media-video"
          src={url}
          controls
          playsInline
          aria-label={label}
          onError={onError}
        />
      )}
    </div>
  )
}
