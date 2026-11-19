import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { contained } from "./paths.js";
import { commandSegments } from "./segments.js";

const PUBLISH_BIN = new Set(["npm", "pnpm", "yarn", "bun"]);
const DELETE_BIN = new Set(["rm", "rmdir", "unlink"]);

/**
 * Classify one shell command. `send` is a message to other people.
 * `alwaysAsk` is publish, or a delete outside the bot folder.
 */
export function classifyCommand(
  command: string,
  botFolder: string,
  cwd: string,
): { readonly effect: "command" | "send"; readonly alwaysAsk: boolean } {
  if (isSend(command)) return { effect: "send", alwaysAsk: false };
  const alwaysAsk = commandSegments(command).some(
    (argv) => isPublishOrPush(argv) || isOutsideDelete(argv, botFolder, cwd),
  );
  return { effect: "command", alwaysAsk };
}

/** True when any token resolves to `file`, including through a symlink when the file exists. */
export function commandReferencesFile(command: string, cwd: string, file: string): boolean {
  const target = resolve(file);
  const realTarget = existingRealPath(target);
  for (const argv of commandSegments(command)) {
    for (const arg of argv) {
      const resolved = resolve(cwd, arg);
      if (resolved === target) return true;
      if (realTarget === null) continue;
      try {
        if (realpathSync(resolved) === realTarget) return true;
      } catch {
        // not an existing path
      }
    }
  }
  return false;
}

function existingRealPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function isSend(command: string): boolean {
  return commandSegments(command).some((argv) => segmentSends(argv));
}

function segmentSends(argv: readonly string[]): boolean {
  if (argv.some((token) => basename(token) === "maru-mail-send")) return true;
  const script = argv.some((token) => basename(token) === "send.mjs");
  if (script && argv.includes("--draft-json") && !argv.includes("--preview")) return true;
  if (argv.some((token) => token.includes("no-send"))) return false;
  return hasLaterSend(argv);
}

function hasLaterSend(argv: readonly string[]): boolean {
  const start = argv.findIndex((token) => basename(token) === "gog");
  if (start < 0) return false;
  for (let index = start + 1; index < argv.length; index += 1) {
    if (argv[index] === "send") return true;
  }
  return false;
}

function isPublishOrPush(argv: readonly string[]): boolean {
  const bin = argv[0];
  const sub = argv[1];
  if (bin === undefined || sub === undefined) return false;
  const name = basename(bin);
  if (PUBLISH_BIN.has(name) && sub === "publish") return true;
  if (name === "git" && sub === "push") return true;
  if (name === "gh" && sub === "release") return true;
  return false;
}

function isOutsideDelete(argv: readonly string[], folder: string, cwd: string): boolean {
  const bin = argv[0];
  if (bin === undefined || !DELETE_BIN.has(basename(bin))) return false;
  let flags = true;
  for (const arg of argv.slice(1)) {
    if (flags && arg === "--") {
      flags = false;
      continue;
    }
    if (flags && arg.startsWith("-") && arg.length > 1) continue;
    if (!contained(resolve(cwd, arg), [folder])) return true;
  }
  return false;
}
