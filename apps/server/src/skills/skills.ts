import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { errorCode } from "../daemon/errors.js";
import { DIRECTORY_MODE } from "../daemon/paths.js";

const SKILL_NAME = /^[a-z0-9-]+$/;
const FRONT_BYTES = 8192;
const DESCRIPTION_MAX = 1000;

export interface SkillInfo {
  readonly name: string;
  readonly description: string;
}

/** Name and description only. The body is not read. */
export function listSkills(dataDir: string): SkillInfo[] {
  const root = skillsRoot(dataDir);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return [];
    throw error;
  }
  const skills: SkillInfo[] = [];
  for (const name of names) {
    if (!SKILL_NAME.test(name)) continue;
    let info;
    try {
      info = statSync(join(root, name));
    } catch {
      continue;
    }
    if (!info.isDirectory()) continue;
    skills.push({ name, description: skillDescription(join(root, name, "SKILL.md")) });
  }
  skills.sort((left, right) => left.name.localeCompare(right.name));
  return skills;
}

/** The skill body, when a turn uses the skill. Null when the name is not a skill. */
export function readSkill(dataDir: string, name: string): string | null {
  if (!SKILL_NAME.test(name)) return null;
  try {
    return readFileSync(join(skillsRoot(dataDir), name, "SKILL.md"), "utf8");
  } catch {
    return null;
  }
}

/**
 * Link each shipped skill into `<data>/skills/<name>` when that name is
 * absent. A name the data directory already has is left as it is, except a
 * link to a shipped skill that no longer exists, which is removed.
 */
export function ensureShippedSkills(dataDir: string): void {
  const shipped = shippedSkillsRoot();
  if (shipped === null) return;
  const root = skillsRoot(dataDir);
  mkdirSync(root, { recursive: true, mode: DIRECTORY_MODE });
  chmodSync(root, DIRECTORY_MODE);
  removeStaleLinks(root, shipped);
  let names: string[];
  try {
    names = readdirSync(shipped);
  } catch {
    return;
  }
  for (const name of names) {
    if (!SKILL_NAME.test(name)) continue;
    const source = join(shipped, name);
    let info;
    try {
      info = lstatSync(source);
    } catch {
      continue;
    }
    if (!info.isDirectory()) continue;
    const dest = join(root, name);
    try {
      lstatSync(dest);
      continue;
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error;
    }
    symlinkSync(source, dest);
  }
}

/** Remove links into the shipped folder whose skill is no longer shipped, so the name is free again. */
function removeStaleLinks(root: string, shipped: string): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const link = join(root, name);
    try {
      if (!lstatSync(link).isSymbolicLink()) continue;
      const target = resolve(root, readlinkSync(link));
      if (!target.startsWith(shipped + sep) || existsSync(target)) continue;
      unlinkSync(link);
    } catch {
      continue;
    }
  }
}

/** The repo `skills/` directory, found from this file, or null in a stripped layout. */
export function shippedSkillsRoot(from: string = import.meta.url): string | null {
  let dir = dirname(fileURLToPath(from));
  for (let depth = 0; depth < 8; depth += 1) {
    const marker = join(dir, "skills", "maru", "SKILL.md");
    if (existsSync(marker)) return join(dir, "skills");
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function skillsRoot(dataDir: string): string {
  return join(dataDir, "skills");
}

export function skillDescription(file: string): string {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(FRONT_BYTES);
    const count = readSync(fd, buffer, 0, FRONT_BYTES, 0);
    return descriptionFrom(buffer.subarray(0, count).toString("utf8"));
  } catch {
    return "";
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function descriptionFrom(raw: string): string {
  if (!raw.startsWith("---")) return "";
  const newline = raw.indexOf("\n");
  if (newline < 0) return "";
  const close = raw.indexOf("\n---", newline);
  if (close < 0) return "";
  const block = raw.slice(newline + 1, close);
  for (const line of block.split("\n")) {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed.startsWith("description:")) continue;
    let value = trimmed.slice("description:".length).trim();
    if (value === "" || value === ">" || value === "|" || value === ">-" || value === "|-") return "";
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    return value.replace(/\s+/g, " ").slice(0, DESCRIPTION_MAX);
  }
  return "";
}
