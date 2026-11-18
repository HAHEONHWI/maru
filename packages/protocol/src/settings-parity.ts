import type { MethodName } from "./methods.js";

/**
 * Settings parity (spec 0027 §2.4): the Settings screens and the `maru`
 * commands call the same method, and every settings method has a command.
 * Both lists are empty until the CLI exists; task 1.15 fills them.
 */
export const SETTINGS_METHODS: readonly MethodName[] = [];

export type MaruCommand = {
  readonly command: string;
  readonly method: MethodName;
};

export const MARU_COMMANDS: readonly MaruCommand[] = [];

export function missingSettingsCommands(
  settingsMethods: readonly MethodName[],
  commands: readonly MaruCommand[],
): MethodName[] {
  const covered = new Set(commands.map((entry) => entry.method));
  return settingsMethods.filter((method) => !covered.has(method));
}
