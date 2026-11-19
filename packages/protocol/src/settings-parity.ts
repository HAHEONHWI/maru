import type { MethodName } from "./methods.js";

/**
 * Settings parity (spec 0027 §2.4): every method except `hello` has a `maru`
 * command. The task that adds a method adds its command in the same change.
 */
export const SETTINGS_METHODS = [
  "connector.list",
  "connector.add",
  "connector.update",
  "connector.remove",
  "connection.add",
  "connection.update",
  "connection.remove",
  "connection.test",
  "plugin.catalog",
  "plugin.install",
  "plugin.remove",
  "bot.list",
  "bot.create",
  "bot.update",
  "bot.delete",
  "bot.files.list",
  "bot.files.read",
  "bot.files.write",
  "bot.files.delete",
  "profile.read",
  "profile.write",
  "conversation.read",
  "conversation.send",
  "conversation.post",
  "conversation.stop",
  "conversation.retry",
  "conversation.edit",
  "conversation.settings",
  "conversation.markRead",
  "message.react",
  "approval.list",
  "approval.resolve",
  "account.list",
  "account.add",
  "account.remove",
  "account.test",
  "model.list",
  "model.refresh",
  "skill.list",
  "settings.get",
  "settings.update",
  "device.list",
  "device.add",
  "device.revoke",
] as const satisfies readonly MethodName[];

export const HANDSHAKE_METHODS = ["hello"] as const satisfies readonly MethodName[];

export type MaruCommand = {
  readonly command: string;
  readonly method: MethodName;
};

export const MARU_COMMANDS = [
  { command: "maru connector ls", method: "connector.list" },
  { command: "maru connector add", method: "connector.add" },
  { command: "maru connector set", method: "connector.update" },
  { command: "maru connector rm", method: "connector.remove" },
  { command: "maru connector signin", method: "connection.add" },
  { command: "maru connector signout", method: "connection.remove" },
  { command: "maru connector test", method: "connection.test" },
  { command: "maru connector set <connector>/<label>", method: "connection.update" },
  { command: "maru plugin search", method: "plugin.catalog" },
  { command: "maru plugin ls", method: "plugin.catalog" },
  { command: "maru plugin install", method: "plugin.install" },
  { command: "maru plugin rm", method: "plugin.remove" },
  { command: "maru bot ls", method: "bot.list" },
  { command: "maru bot add", method: "bot.create" },
  { command: "maru bot set", method: "bot.update" },
  { command: "maru bot rm", method: "bot.delete" },
  { command: "maru bot file ls", method: "bot.files.list" },
  { command: "maru bot file read", method: "bot.files.read" },
  { command: "maru bot file write", method: "bot.files.write" },
  { command: "maru bot file rm", method: "bot.files.delete" },
  { command: "maru profile read", method: "profile.read" },
  { command: "maru profile write", method: "profile.write" },
  { command: "maru conversation read", method: "conversation.read" },
  { command: "maru conversation send", method: "conversation.send" },
  { command: "maru send", method: "conversation.post" },
  { command: "maru conversation stop", method: "conversation.stop" },
  { command: "maru conversation retry", method: "conversation.retry" },
  { command: "maru conversation edit", method: "conversation.edit" },
  { command: "maru conversation settings", method: "conversation.settings" },
  { command: "maru conversation mark-read", method: "conversation.markRead" },
  { command: "maru react", method: "message.react" },
  { command: "maru approval ls", method: "approval.list" },
  { command: "maru approval resolve", method: "approval.resolve" },
  { command: "maru account ls", method: "account.list" },
  { command: "maru account add", method: "account.add" },
  { command: "maru account rm", method: "account.remove" },
  { command: "maru account test", method: "account.test" },
  { command: "maru model ls", method: "model.list" },
  { command: "maru model refresh", method: "model.refresh" },
  { command: "maru skill ls", method: "skill.list" },
  { command: "maru settings get", method: "settings.get" },
  { command: "maru settings set", method: "settings.update" },
  { command: "maru device ls", method: "device.list" },
  { command: "maru device pair", method: "device.add" },
  { command: "maru device revoke", method: "device.revoke" },
] as const satisfies readonly MaruCommand[];

export function missingSettingsCommands(
  settingsMethods: readonly MethodName[],
  commands: readonly MaruCommand[],
): MethodName[] {
  const covered = new Set(commands.map((entry) => entry.method));
  return settingsMethods.filter((method) => !covered.has(method));
}
