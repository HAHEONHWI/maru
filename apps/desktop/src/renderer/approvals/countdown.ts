const pad = (value: number) => String(value).padStart(2, '0')

export function formatCountdown(expiresAtMs: number, now: number): string {
  const remainingMs = expiresAtMs - now
  if (remainingMs <= 0) return 'expired'
  const totalSeconds = Math.ceil(remainingMs / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const clock =
    hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
  return `expires in ${clock}`
}
