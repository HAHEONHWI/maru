import { approveHint, type Pairing } from './connection'

export function PairingHint({ pairing }: { pairing: Pairing }) {
  const { lead, command } = approveHint(pairing)
  return (
    <div className="pairing-hint">
      <p>{lead}</p>
      <code className="approve-command">{command}</code>
      <p>Maru keeps retrying and connects once you approve it.</p>
    </div>
  )
}
