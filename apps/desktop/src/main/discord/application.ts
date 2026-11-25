/** Empty until the owner pastes the Discord application id. An empty id hides the setting and opens no socket. */
export const DISCORD_APPLICATION_ID = ''

export function discordPresenceAvailable(applicationId: string = DISCORD_APPLICATION_ID): boolean {
  return applicationId.trim() !== ''
}
