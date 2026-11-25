import type { MethodName } from "./methods.js";

/**
 * Methods that change nothing on the server. While the main device is moving,
 * the server answers these and refuses every other method, so a method that is
 * added later is refused until it is listed here (spec 0038, Lock).
 */
export const READ_METHODS = [
  "app.version",
  "bot.list",
  "bot.templates",
  "bot.files.list",
  "bot.files.read",
  "profile.read",
  "device.list",
  "pin.list",
  "agent.list",
  "run.list",
  "account.list",
  "model.list",
  "skill.list",
  "skill.evidence.list",
  "skill.proposal.list",
  "skill.loop.get",
  "settings.get",
  "prefs.get",
  "conversation.read",
  "artifact.list",
  "conversation.queue.list",
  "routine.list",
  "hook.list",
  "wake.list",
  "worker.list",
  "approval.list",
  "connector.list",
  "plugin.catalog",
  "document.list",
  "document.search",
  "document.backlinks",
  "document.revisions",
  "document.sync",
  "mcp.token.list",
  "document.open",
  "document.close",
  "collection.query",
  "backup.status",
  "usage.list",
  "desktop.list",
  "primary.check",
  "primary.status",
  "import.exportSkill",
] as const satisfies readonly MethodName[];

const READS: ReadonlySet<string> = new Set(READ_METHODS);

export function isReadMethod(method: MethodName): boolean {
  return READS.has(method);
}
