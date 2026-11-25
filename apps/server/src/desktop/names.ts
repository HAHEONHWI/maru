const BODY_MAX = 40;

/** Docker-safe fragment of a bot id. Different letter case collapses to one container. */
export function safeBotToken(botId: string): string {
  const lower = botId
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[^a-z0-9]+$/, "");
  const body = lower.slice(0, BODY_MAX);
  return body.length === 0 ? "bot" : body;
}

export function containerName(botId: string): string {
  return `maru-desktop-${safeBotToken(botId)}`;
}

export function volumeName(botId: string): string {
  return `maru-desktop-home-${safeBotToken(botId)}`;
}
