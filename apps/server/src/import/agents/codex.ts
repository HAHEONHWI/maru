import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { NamedCount } from "../model.js";
import { planCodexSessions } from "./codex-sessions.js";
import {
  emptyFileLanding,
  isRealDirectory,
  planFileCopies,
  readRegularBytes,
  type FileCandidate,
  type FileLanding,
} from "./files.js";
import { buildSourcePlan, SESSION_KINDS, type AgentPlan, type AgentReadInput } from "./registry.js";
import {
  commandRequests,
  emptySkillLanding,
  folderRequests,
  planSkills,
  type SkillLanding,
} from "./skills.js";

const SYSTEM = new Set([".system"]);
const SESSION_COUNT_KINDS = new Set(["sessions", "messages", "steps"]);

export async function readCodex(input: AgentReadInput): Promise<AgentPlan> {
  const files = buildSourcePlan(SESSION_KINDS, codexMemory(input), codexSkills(input));
  const sessions = await planCodexSessions(input);
  return {
    ...files,
    counts: withSessionCounts(files.counts, sessions.counts),
    skipped: [...files.skipped, ...sessions.skipped],
    sessions: sessions.sessions,
  };
}

function withSessionCounts(files: readonly NamedCount[], sessions: readonly NamedCount[]): NamedCount[] {
  return files.map((count) => {
    if (!SESSION_COUNT_KINDS.has(count.kind)) return count;
    return sessions.find((item) => item.kind === count.kind) ?? count;
  });
}

function codexMemory(input: AgentReadInput): FileLanding {
  const botId = input.botId;
  if (botId === null) return emptyFileLanding();
  return planFileCopies({
    dataDir: input.dataDir,
    botId,
    source: "codex",
    deviceId: input.deviceId,
    folder: input.folder,
    files: codexMemoryFiles(input.root),
  });
}

function codexSkills(input: AgentReadInput): SkillLanding {
  if (!isRealDirectory(input.root)) return emptySkillLanding();
  const requests = [
    ...folderRequests(input.root, "skills", SYSTEM),
    ...folderRequests(input.root, "memories/skills", new Set()),
    ...commandRequests(input.root, "prompts", false),
  ];
  return planSkills({ dataDir: input.dataDir, source: "codex", deviceId: input.deviceId, requests });
}

function codexMemoryFiles(root: string): FileCandidate[] {
  if (!isRealDirectory(root)) return [];
  const files: FileCandidate[] = [];
  const instructions = readRegularBytes(join(root, "AGENTS.md"));
  if (instructions !== null) files.push({ sourcePath: "AGENTS.md", relativePath: "AGENTS.md", bytes: instructions });
  walkMemories(join(root, "memories"), "memories", files);
  return files;
}

function walkMemories(dir: string, prefix: string, files: FileCandidate[]): void {
  if (!isRealDirectory(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (prefix === "memories" && entry.name === "skills") continue;
      walkMemories(join(dir, entry.name), `${prefix}/${entry.name}`, files);
      continue;
    }
    if (!entry.isFile()) continue;
    const bytes = readRegularBytes(join(dir, entry.name));
    if (bytes === null) continue;
    const sourcePath = `${prefix}/${entry.name}`;
    files.push({ sourcePath, relativePath: sourcePath, bytes });
  }
}
