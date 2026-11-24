import { lstat, readdir, rmdir } from "node:fs/promises";
import { chmod, copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { errorCode } from "../../daemon/errors.js";
import { DIRECTORY_MODE, FILE_MODE } from "../../daemon/paths.js";
import { isInsideDirectory } from "../model.js";
import { matchesAllowlist, type AllowRule } from "./registry.js";

const EXPORT_NAME = /^grok-bot-export-.*\.json$/;

export function dataPath(dataDir: string, relativePath: string): string {
  if (relativePath.length === 0 || relativePath.startsWith("/") || relativePath.split("/").includes("..")) {
    throw new Error("refusing a file path outside the data directory");
  }
  const absolute = resolve(dataDir, ...relativePath.split("/"));
  if (!isInsideDirectory(dataDir, absolute)) throw new Error("refusing a file path outside the data directory");
  return absolute;
}

export async function makePrivateDir(dataDir: string, relativeDir: string): Promise<string> {
  const absolute = dataPath(dataDir, relativeDir);
  await mkdir(absolute, { recursive: true, mode: DIRECTORY_MODE });
  await chmodInside(dataDir, absolute);
  return absolute;
}

export async function listAllowlisted(root: string, rules: readonly AllowRule[]): Promise<string[]> {
  const info = await lstat(root);
  if (info.isSymbolicLink() || !info.isDirectory()) return [];
  const found: string[] = [];
  await walk(root, root, rules, found);
  found.sort();
  return found;
}

export async function listExportNames(exportRoot: string): Promise<string[]> {
  const info = await lstat(exportRoot);
  if (info.isSymbolicLink() || !info.isDirectory()) return [];
  const entries = await readdir(exportRoot, { withFileTypes: true });
  return entries
    .filter((entry) => !entry.isSymbolicLink() && entry.isFile() && EXPORT_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export async function copyRegularFile(source: string, dest: string, modeRoot: string): Promise<void> {
  const info = await lstat(source);
  if (info.isSymbolicLink() || !info.isFile()) return;
  await mkdir(dirname(dest), { recursive: true, mode: DIRECTORY_MODE });
  await chmodInside(modeRoot, dirname(dest));
  await copyFile(source, dest);
  await chmod(dest, FILE_MODE);
}

export async function removeLeftoverStaging(dataDir: string, source: string): Promise<void> {
  if (source.length === 0 || source.includes("/") || source.includes("\\") || source.includes("..")) return;
  const importDir = join(dataDir, "import");
  let entries;
  try {
    entries = await readdir(importDir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  const prefix = `${source}-`;
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    if (!entry.name.startsWith(prefix)) continue;
    if (entry.name.includes("..") || entry.name.includes("/") || entry.name.includes("\\")) continue;
    const folder = join(importDir, entry.name);
    if (!isInsideDirectory(dataDir, folder)) continue;
    await rm(join(folder, "staging"), { recursive: true, force: true });
    await removeIfEmpty(folder);
  }
}

export async function removeIfEmpty(directory: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(directory);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  if (entries.length === 0) await rmdir(directory);
}

async function walk(root: string, dir: string, rules: readonly AllowRule[], found: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(root, absolute, rules, found);
      continue;
    }
    if (!entry.isFile()) continue;
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) continue;
    const relativePath = relativePosix(root, absolute);
    if (relativePath === null || !matchesAllowlist(relativePath, rules)) continue;
    found.push(relativePath);
  }
}

function relativePosix(root: string, target: string): string | null {
  if (!isInsideDirectory(root, target)) return null;
  const rel = relative(root, target);
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.split(sep).join("/");
}

async function chmodInside(root: string, directory: string): Promise<void> {
  const stop = resolve(root);
  let current = resolve(directory);
  for (let depth = 0; depth < 64; depth += 1) {
    if (current === stop) return;
    if (!isInsideDirectory(stop, current)) return;
    await chmod(current, DIRECTORY_MODE);
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}
