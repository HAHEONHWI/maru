import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { DIRECTORY_MODE } from "../daemon/paths.js";

export const CLAUDE_HOMES_DIRNAME = "claude-accounts";

let root: string | null = null;

export function setClaudeHomesRoot(dataDir: string | null): void {
  root = dataDir === null ? null : join(dataDir, CLAUDE_HOMES_DIRNAME);
}

export function claudeHomePath(accountId: string): string | null {
  if (root === null) return null;
  return join(root, folderName(accountId));
}

export function hasClaudeHome(accountId: string): boolean {
  const path = claudeHomePath(accountId);
  return path !== null && existsSync(path);
}

export function claudeAccountEnv(accountId: string): Readonly<Record<string, string>> {
  const path = claudeHomePath(accountId);
  if (path === null || !existsSync(path)) return {};
  return { CLAUDE_CONFIG_DIR: path };
}

export async function createClaudeHome(accountId: string): Promise<void> {
  const path = claudeHomePath(accountId);
  if (path === null) throw new Error("Claude account folders are not set up");
  await mkdir(path, { recursive: true, mode: DIRECTORY_MODE });
}

export const CLAUDE_CREDENTIALS_FILENAME = ".credentials.json";

export async function signOutClaudeHome(accountId: string, logOut: (folder: string) => Promise<void>): Promise<void> {
  const path = claudeHomePath(accountId);
  if (path === null || !existsSync(path)) return;
  await logOut(path);
  await rm(join(path, CLAUDE_CREDENTIALS_FILENAME), { force: true });
}

export async function removeClaudeHome(accountId: string): Promise<void> {
  const path = claudeHomePath(accountId);
  if (path === null) return;
  await rm(path, { recursive: true, force: true });
}

function folderName(accountId: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(accountId)) return accountId;
  return `id-${createHash("sha256").update(accountId).digest("hex").slice(0, 32)}`;
}
