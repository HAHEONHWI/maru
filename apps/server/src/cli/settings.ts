import { randomUUID } from "node:crypto";
import { PERMISSION_MODES, type PermissionMode, type Settings } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

export type SettingsArgs =
  | { readonly action: "get" }
  | {
      readonly action: "set";
      readonly permission?: PermissionMode;
      readonly effort?: string | null;
      readonly device?: string | null;
      readonly folder?: string | null;
      readonly confirm?: "full-access";
    };

export const SETTINGS_USAGE = `  settings get                         print account defaults
  settings set [--permission <mode>] [--effort <level> | --no-effort]
               [--device <id> | --no-device] [--folder <path> | --no-folder]
               [--confirm full-access]
`;

export function parseSettingsArgs(argv: readonly string[]): SettingsArgs {
  const [action, ...rest] = argv;
  if (action === "get") {
    if (rest.length > 0) throw new UsageError("settings get takes no arguments");
    return { action };
  }
  if (action !== "set") throw new UsageError("usage: maru settings get | set");
  return { action, ...parseSet(rest) };
}

export async function runSettings(args: SettingsArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (args.action === "get") return formatSettings(await callMethod(socketPath, "settings.get", {}, undefined, env));
  const settings = await callMethod(
    socketPath,
    "settings.update",
    {
      key: randomUUID(),
      ...(args.permission === undefined ? {} : { permission: args.permission }),
      ...(args.effort === undefined ? {} : { effort: args.effort }),
      ...(args.device === undefined ? {} : { device: args.device }),
      ...(args.folder === undefined ? {} : { folder: args.folder }),
      ...(args.confirm === undefined ? {} : { confirm: args.confirm }),
    },
    undefined,
    env,
  );
  return formatSettings(settings);
}

function formatSettings(settings: Settings): string {
  return `permission: ${settings.permission}\neffort: ${settings.effort ?? "-"}\ndevice: ${settings.device ?? "-"}\nfolder: ${settings.folder ?? "-"}\n`;
}

function parseSet(argv: readonly string[]): Omit<Extract<SettingsArgs, { action: "set" }>, "action"> {
  let permission: PermissionMode | undefined;
  let effort: string | undefined;
  let clearEffort = false;
  let device: string | undefined;
  let clearDevice = false;
  let folder: string | undefined;
  let clearFolder = false;
  let confirm: "full-access" | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--permission" || token.startsWith("--permission=")) {
      if (permission !== undefined) throw new UsageError("--permission was given twice");
      const read = readValue(argv, index, "--permission");
      permission = permissionOf(read.value);
      index = read.index;
      continue;
    }
    if (token === "--effort" || token.startsWith("--effort=")) {
      if (effort !== undefined) throw new UsageError("--effort was given twice");
      if (clearEffort) throw new UsageError("--effort and --no-effort cannot be combined");
      const read = readValue(argv, index, "--effort");
      effort = read.value;
      index = read.index;
      continue;
    }
    if (token === "--no-effort") {
      if (clearEffort) throw new UsageError("--no-effort was given twice");
      if (effort !== undefined) throw new UsageError("--effort and --no-effort cannot be combined");
      clearEffort = true;
      continue;
    }
    if (token === "--device" || token.startsWith("--device=")) {
      if (device !== undefined) throw new UsageError("--device was given twice");
      if (clearDevice) throw new UsageError("--device and --no-device cannot be combined");
      const read = readValue(argv, index, "--device");
      device = read.value;
      index = read.index;
      continue;
    }
    if (token === "--no-device") {
      if (clearDevice) throw new UsageError("--no-device was given twice");
      if (device !== undefined) throw new UsageError("--device and --no-device cannot be combined");
      clearDevice = true;
      continue;
    }
    if (token === "--folder" || token.startsWith("--folder=")) {
      if (folder !== undefined) throw new UsageError("--folder was given twice");
      if (clearFolder) throw new UsageError("--folder and --no-folder cannot be combined");
      const read = readValue(argv, index, "--folder");
      folder = read.value;
      index = read.index;
      continue;
    }
    if (token === "--no-folder") {
      if (clearFolder) throw new UsageError("--no-folder was given twice");
      if (folder !== undefined) throw new UsageError("--folder and --no-folder cannot be combined");
      clearFolder = true;
      continue;
    }
    if (token === "--confirm" || token.startsWith("--confirm=")) {
      if (confirm !== undefined) throw new UsageError("--confirm was given twice");
      const read = readValue(argv, index, "--confirm");
      if (read.value !== "full-access") throw new UsageError("usage: maru settings set --confirm full-access");
      confirm = "full-access";
      index = read.index;
      continue;
    }
    throw new UsageError(`unknown option ${token}`);
  }
  if (permission === undefined && effort === undefined && !clearEffort && device === undefined && !clearDevice && folder === undefined && !clearFolder) {
    throw new UsageError("usage: maru settings set needs a setting");
  }
  return {
    ...(permission === undefined ? {} : { permission }),
    ...(effort !== undefined ? { effort } : clearEffort ? { effort: null } : {}),
    ...(device !== undefined ? { device } : clearDevice ? { device: null } : {}),
    ...(folder !== undefined ? { folder } : clearFolder ? { folder: null } : {}),
    ...(confirm === undefined ? {} : { confirm }),
  };
}

function permissionOf(value: string): PermissionMode {
  if ((PERMISSION_MODES as readonly string[]).includes(value)) return value as PermissionMode;
  throw new UsageError(`permission must be one of ${PERMISSION_MODES.join(", ")}`);
}

function readValue(argv: readonly string[], index: number, flag: string): { readonly value: string; readonly index: number } {
  const token = argv[index];
  if (token === undefined) throw new UsageError(`usage: ${flag} <value>`);
  if (token.startsWith(`${flag}=`)) {
    const value = token.slice(flag.length + 1);
    if (value.length === 0) throw new UsageError(`usage: ${flag} <value>`);
    return { value, index };
  }
  const value = argv[index + 1];
  if (value === undefined || value.length === 0 || value.startsWith("-")) throw new UsageError(`usage: ${flag} <value>`);
  return { value, index: index + 1 };
}
