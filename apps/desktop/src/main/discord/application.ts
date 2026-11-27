export const DISCORD_APPLICATION_ID = '1575033236235751424'

export function discordPresenceAvailable(applicationId: string = DISCORD_APPLICATION_ID): boolean {
  return applicationId.trim() !== ''
}
