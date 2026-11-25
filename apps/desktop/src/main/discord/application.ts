/** Empty until the owner pastes the Discord application id. An empty id hides the setting and opens no socket. */
export const DISCORD_APPLICATION_ID = '1575033236235751424'

export function discordPresenceAvailable(applicationId: string = DISCORD_APPLICATION_ID): boolean {
  return applicationId.trim() !== ''
}
