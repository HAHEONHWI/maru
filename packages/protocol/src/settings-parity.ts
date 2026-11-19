import type { MethodName } from "./methods.js";

/**
 * Settings parity (spec 0027 §2.4): the Settings screens and the `maru`
 * commands call the same method, and every settings method has a command.
 * Phase 0 and 1 stay empty until task 1.15. The connector methods are listed
 * now.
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
] as const satisfies readonly MethodName[];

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
] as const satisfies readonly MaruCommand[];

export function missingSettingsCommands(
  settingsMethods: readonly MethodName[],
  commands: readonly MaruCommand[],
): MethodName[] {
  const covered = new Set(commands.map((entry) => entry.method));
  return settingsMethods.filter((method) => !covered.has(method));
}
