import { readdirSync } from "node:fs";
import { join } from "node:path";
import {
  directoryNames,
  emptyFileLanding,
  isRealDirectory,
  planFileCopies,
  readRegularBytes,
  textBytes,
  type FileCandidate,
  type FileLanding,
} from "./files.js";
import { buildSourcePlan, SESSION_KINDS, type AgentPlan, type AgentReadInput } from "./registry.js";
import { commandRequests, emptySkillLanding, folderRequests, planSkills, slugify, type SkillLanding } from "./skills.js";

const SYNCED = new Set(["synced"]);

// Session counts stay zero until the session importer merges its own plan.
export function readClaudeCode(input: AgentReadInput): AgentPlan {
  return buildSourcePlan(SESSION_KINDS, claudeMemory(input), claudeSkills(input));
}

function claudeMemory(input: AgentReadInput): FileLanding {
  const botId = input.botId;
  if (botId === null) return emptyFileLanding();
  return planFileCopies({
    dataDir: input.dataDir,
    botId,
    source: "claude-code",
    deviceId: input.deviceId,
    folder: input.folder,
    files: claudeMemoryFiles(input.root),
  });
}

function claudeSkills(input: AgentReadInput): SkillLanding {
  if (!isRealDirectory(input.root)) return emptySkillLanding();
  const requests = [
    ...folderRequests(input.root, "skills", SYNCED),
    ...commandRequests(input.root, "commands", true),
  ];
  return planSkills({ dataDir: input.dataDir, source: "claude-code", deviceId: input.deviceId, requests });
}

function claudeMemoryFiles(root: string): FileCandidate[] {
  if (!isRealDirectory(root)) return [];
  const files: FileCandidate[] = [];
  const instructions = readRegularBytes(join(root, "CLAUDE.md"));
  if (instructions !== null) files.push({ sourcePath: "CLAUDE.md", relativePath: "CLAUDE.md", bytes: instructions });
  const projects = join(root, "projects");
  const folders = directoryNames(projects);
  const names = assignProjectNames(
    folders.map((folder) => ({ folder, base: projectBase(folder, newestCwd(join(projects, folder))) })),
  );
  for (const folder of folders) {
    const dest = names.get(folder);
    const memory = join(projects, folder, "memory");
    if (dest === undefined || !isSafeSegment(dest) || !isRealDirectory(memory)) continue;
    for (const entry of readdirSync(memory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      const bytes = readRegularBytes(join(memory, entry.name));
      if (bytes === null) continue;
      files.push({
        sourcePath: `projects/${folder}/memory/${entry.name}`,
        relativePath: `${dest}/${entry.name}`,
        bytes,
      });
    }
  }
  return files;
}

function projectBase(folder: string, cwd: string | null): string {
  if (cwd === null) return folder;
  const slug = slugify(lastSegment(cwd));
  return slug.length > 0 ? slug : folder;
}

function newestCwd(projectDir: string): string | null {
  if (!isRealDirectory(projectDir)) return null;
  let winner: { readonly time: number; readonly cwd: string | null; readonly file: string } | null = null;
  for (const entry of readdirSync(projectDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    const bytes = readRegularBytes(join(projectDir, entry.name));
    if (bytes === null) continue;
    const text = textBytes(bytes);
    if (text === null) continue;
    const stamp = sessionCwd(text);
    if (stamp === null || !newerSession(stamp.time, entry.name, winner)) continue;
    winner = { time: stamp.time, cwd: stamp.cwd, file: entry.name };
  }
  return winner === null ? null : winner.cwd;
}

function newerSession(
  time: number,
  file: string,
  winner: { readonly time: number; readonly file: string } | null,
): boolean {
  if (winner === null) return true;
  if (time !== winner.time) return time > winner.time;
  return file > winner.file;
}

function sessionCwd(text: string): { readonly time: number; readonly cwd: string | null } | null {
  let bestTime = Number.NEGATIVE_INFINITY;
  let bestCwd: string | null = null;
  let found = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const record = parseRecord(trimmed);
    if (record === null) continue;
    found = true;
    if (record.time >= bestTime) {
      bestTime = record.time;
      if (record.cwd !== null) bestCwd = record.cwd;
    }
  }
  if (!found) return null;
  return { time: bestTime, cwd: bestCwd };
}

function parseRecord(line: string): { readonly time: number; readonly cwd: string | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as { readonly timestamp?: unknown; readonly cwd?: unknown };
  if (typeof record.timestamp !== "string") return null;
  const time = Date.parse(record.timestamp);
  if (Number.isNaN(time)) return null;
  const cwd = typeof record.cwd === "string" && record.cwd.length > 0 ? record.cwd : null;
  return { time, cwd };
}

interface ProjectBase {
  readonly folder: string;
  readonly base: string;
}

function assignProjectNames(projects: readonly ProjectBase[]): Map<string, string> {
  const groups = new Map<string, ProjectBase[]>();
  for (const project of projects) {
    const list = groups.get(project.base);
    if (list === undefined) groups.set(project.base, [project]);
    else list.push(project);
  }
  const preferred = new Map<string, string>();
  for (const [base, list] of groups) {
    const ordered = list.slice().sort((left, right) => left.folder.localeCompare(right.folder));
    ordered.forEach((project, index) => {
      preferred.set(project.folder, index === 0 ? base : `${base}-${String(index + 1)}`);
    });
  }
  const taken = new Set<string>();
  const assigned = new Map<string, string>();
  const ordered = projects.slice().sort((left, right) => left.folder.localeCompare(right.folder));
  for (const project of ordered) {
    let name = preferred.get(project.folder) ?? project.base;
    if (taken.has(name)) {
      let suffix = 2;
      while (taken.has(`${project.base}-${String(suffix)}`)) suffix += 1;
      name = `${project.base}-${String(suffix)}`;
    }
    taken.add(name);
    assigned.set(project.folder, name);
  }
  return assigned;
}

function lastSegment(cwd: string): string {
  const normalized = cwd.replaceAll("\\", "/").replace(/\/+$/u, "");
  const index = normalized.lastIndexOf("/");
  return index < 0 ? normalized : normalized.slice(index + 1);
}

function isSafeSegment(value: string): boolean {
  return value.length > 0 && value !== "." && value !== ".." && !value.includes("/") && !value.includes("\\") && !value.includes("\0");
}
