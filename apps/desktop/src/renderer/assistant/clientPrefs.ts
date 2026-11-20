import type { ClientPrefsApi, ClientPrefsSnapshot } from '../../shared/client-prefs'
import { followLocalGroups, followServerGroups, localBotGroups } from './groups'
import { followLocalPins, followServerPins, localPinnedAgents } from './pinnedAgents'

export function startClientPrefs(api: ClientPrefsApi): () => void {
  let live = true
  const apply = (snapshot: ClientPrefsSnapshot) => {
    if (!live) return
    if (!snapshot.synced) {
      followLocalPins()
      followLocalGroups()
      return
    }
    followServerPins(snapshot.pins, (pins) => void api.setPins(pins))
    followServerGroups(snapshot.groups, (groups) => void api.setGroups(groups))
  }
  const off = api.onChange(apply)
  void api
    .start({ pins: localPinnedAgents(), groups: localBotGroups() })
    .then(apply)
    .catch(() => undefined)
  return () => {
    live = false
    off()
  }
}
