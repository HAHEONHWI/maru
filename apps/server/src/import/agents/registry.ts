import { lstat, readdir } from "node:fs/promises";
import { posix, win32 } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ImportSourceName, Schedule } from "@chaeyn/maru-protocol";
import { errorCode } from "../../daemon/errors.js";
import type { CountSkip, NamedCount } from "../model.js";
import { readClaudeCode } from "./claude-code.js";
import { readCodex } from "./codex.js";
import type { ImportSessionPlan } from "./sessions.js";

export interface AllowRule {
  readonly include: string;
  readonly exclude?: readonly string[];
}

export const RECORD_KINDS = [
  "bot",
  "conversation",
  "message",
  "reaction",
  "turn",
  "media",
  "routine",
  "routine_run",
  "worker",
  "file",
  "plugin",
  "connector",
  "connection",
] as const;

export type RecordKind = (typeof RECORD_KINDS)[number];

export interface AgentRecord {
  readonly kind: RecordKind;
  readonly sourceId: string;
  readonly rowId: string;
}

/** A file the import will write. `botId` selects the bot file writer. */
export interface PlannedCopy {
  readonly destination: string;
  readonly bytes: Buffer;
  readonly botId?: string;
  readonly botPath?: string;
}

/** A skill the import will create. `files` are the regular files beside `SKILL.md`. */
export interface PlannedSkillWrite {
  readonly name: string;
  readonly content: string;
  readonly files: readonly { readonly path: string; readonly bytes: Buffer }[];
}

/** A zip entry the bundle reader skipped before it planned the import. */
export interface BundleSkip {
  readonly path: string;
  readonly reason: string;
}

/** A new bot the bundle import will create. A reused bot is not in this list. */
export interface PlannedBotWrite {
  readonly id: string;
  readonly name: string;
  readonly color?: string;
  readonly role?: string;
  readonly instructions: string | null;
  readonly avatar: { readonly name: string; readonly type: string; readonly bytes: Buffer } | null;
}

/** A new team the bundle import will create. A reused team is not in this list. */
export interface PlannedTeamWrite {
  readonly id: string;
  readonly title: string;
  readonly coordinator: string;
  readonly members: readonly string[];
}

/** The shared profile, written only when `profile.md` is absent. */
export interface PlannedProfileWrite {
  readonly bytes: Buffer;
}

/** A disabled routine row. The id is stable for the bot, the name, and the prompt. */
export interface PlannedRoutineWrite {
  readonly id: string;
  readonly botId: string;
  readonly name: string;
  readonly prompt: string;
  readonly schedule: Schedule;
}

export interface AgentPlan {
  readonly counts: readonly NamedCount[];
  readonly skipped: readonly CountSkip[];
  readonly records: readonly AgentRecord[];
  readonly copies?: readonly PlannedCopy[];
  readonly skillWrites?: readonly PlannedSkillWrite[];
  readonly sessions?: readonly ImportSessionPlan[];
  readonly botWrites?: readonly PlannedBotWrite[];
  readonly teamWrites?: readonly PlannedTeamWrite[];
  readonly profileWrites?: readonly PlannedProfileWrite[];
  readonly routineWrites?: readonly PlannedRoutineWrite[];
}

export interface AgentReadInput {
  readonly root: string;
  readonly exportDir: string | null;
  readonly botId: string | null;
  readonly dataDir: string;
  readonly deviceId: string;
  readonly folder: string;
  readonly db: DatabaseSync;
  readonly now: string;
  readonly bundleDir?: string | null;
  readonly bundleSkips?: readonly BundleSkip[];
}

export interface LandingPart {
  readonly source: number;
  readonly imported: number;
  readonly skipped: readonly CountSkip[];
  readonly records: readonly AgentRecord[];
}

export type AgentReader = (input: AgentReadInput) => AgentPlan | Promise<AgentPlan>;

export interface AgentSource {
  readonly name: string;
  readonly bot: "required" | "refused";
  readonly takesExport: boolean;
  readonly takesBundle?: boolean;
  readonly kinds: readonly string[];
  readonly allow: readonly AllowRule[];
  readonly read: AgentReader;
  readonly defaultRoot?: (env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform) => string;
  readonly searchRoot?: (env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform) => Promise<string | null>;
}

export const SESSION_KINDS = ["sessions", "messages", "steps", "memory files", "skills"] as const;
export const GROK_KINDS = ["bots", "memories", "facts", "episodic days", "routines", "skills"] as const;

export const CLAUDE_CODE_ALLOW: readonly AllowRule[] = [
  { include: "CLAUDE.md" },
  { include: "projects/*/*.jsonl" },
  { include: "projects/*/*/subagents/*.jsonl" },
  { include: "projects/*/memory/*.md" },
  { include: "skills/*/**", exclude: ["skills/synced/**"] },
  { include: "commands/**/*.md" },
];

export const CODEX_ALLOW: readonly AllowRule[] = [
  { include: "AGENTS.md" },
  { include: "session_index.jsonl" },
  { include: "sessions/*/*/*/rollout-*.jsonl" },
  { include: "archived_sessions/rollout-*.jsonl" },
  { include: "memories/**/*.md" },
  { include: "skills/*/**", exclude: ["skills/.system/**"] },
  { include: "prompts/*.md" },
];

export const GROK_BOT_ALLOW: readonly AllowRule[] = [
  { include: "deleted-agents.json" },
  { include: "agents/*/profile.json" },
  { include: "workflows/*/**" },
];

const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const readers = new Map<string, AgentReader>();

export function emptyPlan(kinds: readonly string[]): AgentPlan {
  return {
    counts: kinds.map((kind) => ({ kind, source: 0, imported: 0 })),
    skipped: [],
    records: [],
  };
}

export function buildSourcePlan(
  kinds: readonly string[],
  memory: LandingPart & { readonly copies: readonly PlannedCopy[] },
  skills: LandingPart & { readonly writes: readonly PlannedSkillWrite[] },
): AgentPlan {
  return {
    counts: kinds.map((kind) => {
      if (kind === "memory files") return { kind, source: memory.source, imported: memory.imported };
      if (kind === "skills") return { kind, source: skills.source, imported: skills.imported };
      return { kind, source: 0, imported: 0 };
    }),
    skipped: [...memory.skipped, ...skills.skipped],
    records: [...memory.records, ...skills.records],
    copies: memory.copies,
    skillWrites: skills.writes,
  };
}

export function setAgentReader(name: string, reader: AgentReader | null): void {
  if (reader === null) readers.delete(name);
  else readers.set(name, reader);
}

export function clearAgentReaders(): void {
  readers.clear();
}

export function agentReader(source: AgentSource): AgentReader {
  return readers.get(source.name) ?? source.read;
}

export function matchesAllowlist(relativePath: string, rules: readonly AllowRule[]): boolean {
  const normalized = relativePath.replaceAll("\\", "/");
  if (normalized.startsWith("/") || normalized.split("/").some((part) => part.length === 0 || part === "." || part === "..")) {
    return false;
  }
  for (const rule of rules) {
    if (!globMatch(rule.include, normalized)) continue;
    const excluded = rule.exclude;
    if (excluded !== undefined && excluded.some((pattern) => globMatch(pattern, normalized))) continue;
    return true;
  }
  return false;
}

/** `**` matches zero or more whole segments, so `commands/**\/*.md` matches `commands/foo.md`. */
function globMatch(pattern: string, path: string): boolean {
  return matchParts(pattern.split("/"), path.split("/"));
}

function matchParts(pattern: readonly string[], parts: readonly string[]): boolean {
  if (pattern.length === 0) return parts.length === 0;
  const head = pattern[0];
  if (head === undefined) return false;
  const rest = pattern.slice(1);
  if (head === "**") {
    if (matchParts(rest, parts)) return true;
    if (parts.length === 0) return false;
    return matchParts(pattern, parts.slice(1));
  }
  const part = parts[0];
  if (part === undefined || !segmentMatch(head, part)) return false;
  return matchParts(rest, parts.slice(1));
}

function segmentMatch(pattern: string, part: string): boolean {
  let expression = "^";
  for (const char of pattern) {
    if (char === "*") expression += ".*";
    else if ("\\.+^${}()|[]".includes(char)) expression += `\\${char}`;
    else expression += char;
  }
  return new RegExp(`${expression}$`).test(part);
}

function pathsFor(platform: NodeJS.Platform): typeof posix {
  return platform === "win32" ? win32 : posix;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0) return undefined;
  return value;
}

export function defaultClaudeRoot(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): string {
  const configured = nonEmpty(env.CLAUDE_CONFIG_DIR);
  if (configured !== undefined) return configured;
  const paths = pathsFor(platform);
  if (platform === "win32") return paths.join(nonEmpty(env.USERPROFILE) ?? home, ".claude");
  return paths.join(home, ".claude");
}

export function defaultCodexRoot(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): string {
  const configured = nonEmpty(env.CODEX_HOME);
  if (configured !== undefined) return configured;
  const paths = pathsFor(platform);
  if (platform === "win32") return paths.join(nonEmpty(env.USERPROFILE) ?? home, ".codex");
  return paths.join(home, ".codex");
}

export function grokAppDataDir(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): string {
  const paths = pathsFor(platform);
  if (platform === "darwin") return paths.join(home, "Library", "Application Support");
  if (platform === "win32") {
    const appData = nonEmpty(env.APPDATA);
    if (appData !== undefined) return appData;
    return paths.join(nonEmpty(env.USERPROFILE) ?? home, "AppData", "Roaming");
  }
  const xdg = nonEmpty(env.XDG_CONFIG_HOME);
  if (xdg !== undefined) return xdg;
  return paths.join(home, ".config");
}

export async function searchGrokRoot(
  env: NodeJS.ProcessEnv,
  home: string,
  platform: NodeJS.Platform,
): Promise<string | null> {
  const paths = pathsFor(platform);
  const parent = grokAppDataDir(env, home, platform);
  let entries;
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
    throw error;
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const dir = paths.join(parent, entry.name);
    if (await qualifies(dir, paths)) found.push(dir);
    if (found.length > 1) return null;
  }
  const only = found[0];
  return found.length === 1 && only !== undefined ? only : null;
}

export async function chooseRoot(
  source: AgentSource,
  from: string | undefined,
  env: NodeJS.ProcessEnv,
  home: string,
  platform: NodeJS.Platform,
): Promise<string | null> {
  if (from !== undefined) return from;
  if (source.searchRoot !== undefined) return source.searchRoot(env, home, platform);
  if (source.defaultRoot !== undefined) return source.defaultRoot(env, home, platform);
  return null;
}

const AGENT_SOURCES: Readonly<Record<ImportSourceName, AgentSource>> = {
  "claude-code": {
    name: "claude-code",
    bot: "required",
    takesExport: false,
    kinds: SESSION_KINDS,
    allow: CLAUDE_CODE_ALLOW,
    defaultRoot: defaultClaudeRoot,
    read: readClaudeCode,
  },
  codex: {
    name: "codex",
    bot: "required",
    takesExport: false,
    kinds: SESSION_KINDS,
    allow: CODEX_ALLOW,
    defaultRoot: defaultCodexRoot,
    read: readCodex,
  },
  "grok-bot": {
    name: "grok-bot",
    bot: "refused",
    takesExport: true,
    takesBundle: true,
    kinds: GROK_KINDS,
    allow: GROK_BOT_ALLOW,
    searchRoot: searchGrokRoot,
    read: (input) => import("./grok-bot-bundle.js").then((mod) => mod.readGrokBundle(input)),
  },
};

export function agentSource(name: ImportSourceName): AgentSource {
  return AGENT_SOURCES[name];
}

async function qualifies(dir: string, paths: typeof posix): Promise<boolean> {
  let info;
  try {
    info = await lstat(dir);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) return false;
  const deleted = await isRegularFile(paths.join(dir, "deleted-agents.json"));
  const sourceMap = await isRegularFile(paths.join(dir, "source-map.json"));
  if (!deleted && !sourceMap) return false;
  const agents = paths.join(dir, "agents");
  let agentsInfo;
  try {
    agentsInfo = await lstat(agents);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
  if (agentsInfo.isSymbolicLink() || !agentsInfo.isDirectory()) return false;
  const entries = await readdir(agents, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    if (!AGENT_ID.test(entry.name)) continue;
    if (await isRegularFile(paths.join(agents, entry.name, "profile.json"))) return true;
  }
  return false;
}

async function isRegularFile(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isFile() && !info.isSymbolicLink();
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
}
