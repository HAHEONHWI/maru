import { readdirSync } from "node:fs";
import { join } from "node:path";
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

// Session counts stay zero until the session importer merges its own plan.
export function readCodex(input: AgentReadInput): AgentPlan {
  return buildSourcePlan(SESSION_KINDS, codexMemory(input), codexSkills(input));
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
