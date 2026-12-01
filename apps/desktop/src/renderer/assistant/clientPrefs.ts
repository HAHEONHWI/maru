import type { ClientPrefsApi, ClientPrefsSnapshot } from '../../shared/client-prefs'
import { followLocalPins, followServerPins, localPinnedAgents } from './pinnedAgents'

export function startClientPrefs(api: ClientPrefsApi): () => void {
  let live = true
  const apply = (snapshot: ClientPrefsSnapshot) => {
    if (!live) return
    if (!snapshot.synced) {
      followLocalPins()
      return
    }
    followServerPins(snapshot.pins, (pins) => void api.setPins(pins))
  }
  const off = api.onChange(apply)
  void api
    .start({ pins: localPinnedAgents(), groups: [] })
    .then(apply)
    .catch(() => undefined)
  return () => {
    live = false
    off()
  }
}
