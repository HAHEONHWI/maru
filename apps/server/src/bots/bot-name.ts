const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_KEY = /^agent:[^:\s]+:\S+$/;

export const ANOTHER_BOT = "another bot";

/** The name `Message from` prints. A UUID or session key is not a name. */
export function botMessageName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || UUID.test(trimmed) || SESSION_KEY.test(trimmed)) return ANOTHER_BOT;
  return trimmed;
}
