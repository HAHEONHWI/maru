import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { id, isPlainObject, label, parse } from "@chaeyn/maru-protocol";
import { errorCode } from "../daemon/errors.js";
import { planOpenClawMcp } from "./mcp.js";
import {
  isInsideDirectory,
  matchChain,
  type ImportAccount,
  type ImportFacts,
  type ImportPlan,
  type PlannedBot,
  type PlannedFile,
  type PlannedMessage,
  type PlannedReaction,
  type PlannedTranscript,
  type PlannedTurn,
  type Skipped,
} from "./model.js";
import { readTranscript, sessionKind } from "./transcripts.js";

const INSTRUCTION_FILES = ["AGENTS.md", "SOUL.md", "IDENTITY.md"] as const;
const CREDENTIAL_NAMES = new Set([
  "secrets.json",
  "auth.json",
  "auth-profiles.json",
  "openclaw.plugin.json",
  "openclaw.sqlite",
]);
const EPISODIC = /^memory\/(\d{4}-\d{2}-\d{2}(?:-.+)?\.md)$/;
const WORKER_JOB = /^work\/jobs\/[^/]+\.json$/;

interface ReadyAgent {
  readonly id: string;
  readonly name: string;
  readonly workspace: string;
  readonly refs: readonly string[];
}

interface ListedPath {
  readonly relative: string;
  readonly absolute: string;
  readonly kind: "file" | "symlink";
}

export function readOpenClawState(
  stateDir: string,
  accounts: readonly ImportAccount[],
  importFolder: string,
  facts: ImportFacts,
  now: string,
): ImportPlan {
  const root = resolve(stateDir);
  const config = readConfig(root);
  const skipped: Skipped[] = [];
  const bots: PlannedBot[] = [];
  const files: PlannedFile[] = [];
  const transcripts: PlannedTranscript[] = [];
  const destinations = new Set<string>();
  const credentialPaths = new Set<string>();
  const mediaPaths = new Set<string>();
  let botSource = 0;
  let messages = 0;
  let cards = 0;
  let media = 0;
  let fileSource = 0;

  const ready: ReadyAgent[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of config.agents.entries()) {
    botSource += 1;
    const prepared = prepareAgent(root, entry, index, config.defaults);
    if (prepared.skip !== undefined) {
      skipped.push(prepared.skip);
      continue;
    }
    const agent = prepared.agent;
    if (agent === undefined) continue;
    if (seen.has(agent.id)) {
      skipped.push({ kind: "agent", sourceId: agent.id, reason: "duplicate id" });
      continue;
    }
    seen.add(agent.id);
    ready.push(agent);
  }

  const defaultId = chooseDefault(ready, config.defaultId);
  for (const agent of ready) {
    const matched = matchChain(agent.refs, accounts);
    bots.push({
      sourceId: agent.id,
      id: agent.id,
      name: agent.name,
      chain: matched.chain,
      unmatched: matched.unmatched,
    });
    for (const ref of matched.unmatched) {
      skipped.push({ kind: "model", sourceId: `${agent.id} ${ref}`, reason: "no matching account" });
    }
    for (const ref of matched.overflow) {
      skipped.push({ kind: "model", sourceId: `${agent.id} ${ref}`, reason: "chain is full" });
    }
    const workspace = readWorkspace({
      stateDir: root,
      agent,
      importFolder,
      isDefault: agent.id === defaultId,
      files,
      skipped,
      destinations,
      credentialPaths,
      mediaPaths,
    });
    fileSource += workspace.files;
    media += workspace.media;
    const sessions = readSessions(root, agent.id, now, skipped);
    messages += sessions.messages;
    cards += sessions.cards;
    if (sessions.transcript !== null) transcripts.push(sessions.transcript);
  }

  collectCredentials(root, credentialPaths, skipped);
  media += collectStateMedia(root, mediaPaths, credentialPaths, skipped);
  const routines = readJobs(root, skipped);
  const mcp = planOpenClawMcp(
    root,
    ready.map((agent) => agent.workspace),
    facts,
  );
  const written = countWritten(transcripts);

  return {
    bots,
    files,
    connectors: mcp.connectors,
    transcripts,
    skipped: [...skipped, ...mcp.skipped],
    counts: {
      bots: { source: botSource, imported: bots.length },
      messages: { source: messages, imported: written.messages },
      cards: { source: cards, imported: written.cards },
      routines: { source: routines, imported: 0 },
      files: { source: fileSource, imported: fileSource },
      media: { source: media, imported: 0 },
      connectors: { source: mcp.source, imported: mcp.connectors.length },
    },
  };
}

function countWritten(transcripts: readonly PlannedTranscript[]): { readonly messages: number; readonly cards: number } {
  let messages = 0;
  let cards = 0;
  for (const transcript of transcripts) {
    for (const message of transcript.messages) {
      if (message.kind === "card") cards += 1;
      else messages += 1;
    }
  }
  return { messages, cards };
}

interface WorkspaceInput {
  readonly stateDir: string;
  readonly agent: ReadyAgent;
  readonly importFolder: string;
  readonly isDefault: boolean;
  readonly files: PlannedFile[];
  readonly skipped: Skipped[];
  readonly destinations: Set<string>;
  readonly credentialPaths: Set<string>;
  readonly mediaPaths: Set<string>;
}

function readWorkspace(input: WorkspaceInput): { readonly files: number; readonly media: number } {
  const instructions = new Map<string, Buffer>();
  const instructionOrigins: string[] = [];
  let fileSource = 0;
  let media = 0;
  for (const listed of listTree(input.agent.workspace)) {
    const noted = `${input.agent.id}/${listed.relative}`;
    if (listed.kind === "symlink") {
      input.skipped.push({ kind: "symlink", sourceId: noted, reason: "not followed" });
      continue;
    }
    const fromState = posixRelative(input.stateDir, listed.absolute);
    if (isCredentialPath(listed.relative) || isCredentialPath(fromState)) {
      noteCredential(input.credentialPaths, input.skipped, fromState);
      continue;
    }
    if (isUnderMediaDir(listed.relative)) {
      if (!input.mediaPaths.has(listed.absolute)) {
        input.mediaPaths.add(listed.absolute);
        input.skipped.push({ kind: "media", sourceId: noted, reason: "media not imported" });
        media += 1;
      }
      continue;
    }
    const bytes = readFileSync(listed.absolute);
    const origin = noted;
    fileSource += 1;
    if ((INSTRUCTION_FILES as readonly string[]).includes(listed.relative)) {
      instructions.set(listed.relative, bytes);
      instructionOrigins.push(origin);
      pushFile(input, {
        sourceId: `${input.importFolder}/${input.agent.id}/${listed.relative}`,
        destination: `${input.importFolder}/${input.agent.id}/${listed.relative}`,
        bytes,
        origins: [origin],
      });
      continue;
    }
    if (listed.relative === "USER.md") {
      if (input.isDefault) {
        pushFile(input, { sourceId: "profile.md", destination: "profile.md", bytes, origins: [origin] });
      } else {
        const destination = `${input.importFolder}/${input.agent.id}/USER.md`;
        pushFile(input, { sourceId: destination, destination, bytes, origins: [origin] });
        input.skipped.push({ kind: "profile", sourceId: noted, reason: "manual merge" });
      }
      continue;
    }
    if (listed.relative === "MEMORY.md") {
      const destination = `bots/${input.agent.id}/memory/facts.md`;
      pushFile(input, { sourceId: destination, destination, bytes, origins: [origin] });
      continue;
    }
    const episodic = EPISODIC.exec(listed.relative);
    const episodicName = episodic?.[1];
    if (episodicName !== undefined) {
      const destination = `bots/${input.agent.id}/memory/episodic/${episodicName}`;
      pushFile(input, { sourceId: destination, destination, bytes, origins: [origin] });
      continue;
    }
    const destination = `bots/${input.agent.id}/${listed.relative}`;
    pushFile(input, { sourceId: destination, destination, bytes, origins: [origin] });
    if (WORKER_JOB.test(listed.relative)) {
      input.skipped.push({ kind: "worker", sourceId: noted, reason: "worker row not imported" });
    }
  }
  if (instructionOrigins.length > 0) {
    const chunks: Buffer[] = [];
    for (const name of INSTRUCTION_FILES) {
      const bytes = instructions.get(name);
      if (bytes === undefined) continue;
      chunks.push(Buffer.from(`# ${name}\n\n`, "utf8"), bytes);
    }
    const destination = `bots/${input.agent.id}/instructions.md`;
    pushFile(input, {
      sourceId: destination,
      destination,
      bytes: Buffer.concat(chunks),
      origins: instructionOrigins,
    });
  }
  return { files: fileSource, media };
}

function pushFile(input: WorkspaceInput, file: PlannedFile): void {
  if (input.destinations.has(file.destination)) throw new Error("duplicate import path");
  input.destinations.add(file.destination);
  input.files.push(file);
}

function prepareAgent(
  stateDir: string,
  value: unknown,
  index: number,
  defaults: { readonly workspace: string | undefined; readonly model: readonly string[] },
): { readonly agent?: ReadyAgent; readonly skip?: Skipped } {
  const fallback = `agents.list[${String(index)}]`;
  if (!isPlainObject(value)) return { skip: { kind: "agent", sourceId: fallback, reason: "not an agent" } };
  if (typeof value.id !== "string" || !parse(id, value.id).ok) {
    const sourceId = typeof value.id === "string" && value.id.length > 0 ? oneLine(value.id) : fallback;
    return { skip: { kind: "agent", sourceId, reason: "id is not usable" } };
  }
  const workspace = typeof value.workspace === "string" && value.workspace.length > 0 ? value.workspace : defaults.workspace;
  if (workspace === undefined) {
    return { skip: { kind: "workspace", sourceId: value.id, reason: "workspace is missing" } };
  }
  const resolved = resolveWorkspace(stateDir, workspace, value.id);
  if (resolved.skip !== undefined) return { skip: resolved.skip };
  const refs = "model" in value ? (readModel(value.model) ?? []) : defaults.model;
  return {
    agent: {
      id: value.id,
      name: readName(value, value.id),
      workspace: resolved.path ?? workspace,
      refs,
    },
  };
}

function resolveWorkspace(
  stateDir: string,
  workspace: string,
  agentId: string,
): { readonly path?: string; readonly skip?: Skipped } {
  if (workspace.includes("\0") || workspace.split(/[\\/]/).includes("..")) {
    return { skip: { kind: "workspace", sourceId: agentId, reason: "outside the state directory" } };
  }
  const absolute = isAbsolute(workspace) ? resolve(workspace) : resolve(stateDir, workspace);
  if (!isInsideDirectory(stateDir, absolute)) {
    return { skip: { kind: "workspace", sourceId: agentId, reason: "outside the state directory" } };
  }
  if (pathHasSymlink(stateDir, absolute)) {
    return { skip: { kind: "symlink", sourceId: `${agentId}/${posixRelative(stateDir, absolute)}`, reason: "not followed" } };
  }
  let info;
  try {
    info = lstatSync(absolute);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { skip: { kind: "workspace", sourceId: agentId, reason: "workspace is missing" } };
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    return { skip: { kind: "symlink", sourceId: posixRelative(stateDir, absolute), reason: "not followed" } };
  }
  if (!info.isDirectory()) {
    return { skip: { kind: "workspace", sourceId: agentId, reason: "workspace is missing" } };
  }
  return { path: absolute };
}

function readName(value: Record<string, unknown>, agentId: string): string {
  const named = typeof value.name === "string" ? value.name : "";
  const identity = isPlainObject(value.identity) && typeof value.identity.name === "string" ? value.identity.name : "";
  const chosen = named.length > 0 ? named : identity.length > 0 ? identity : agentId;
  const parsed = parse(label, chosen);
  return parsed.ok ? parsed.value : agentId;
}

function readModel(value: unknown): readonly string[] | undefined {
  if (typeof value === "string") return value.length > 0 ? [value] : [];
  if (!isPlainObject(value)) return undefined;
  const refs: string[] = [];
  if (typeof value.primary === "string" && value.primary.length > 0) refs.push(value.primary);
  if (Array.isArray(value.fallbacks)) {
    for (const entry of value.fallbacks) {
      if (typeof entry === "string" && entry.length > 0) refs.push(entry);
    }
  }
  return refs;
}

function chooseDefault(agents: readonly ReadyAgent[], requested: string | undefined): string | undefined {
  if (requested !== undefined && agents.some((agent) => agent.id === requested)) return requested;
  const main = agents.find((agent) => agent.id === "main");
  if (main !== undefined) return main.id;
  return agents[0]?.id;
}

function readSessions(
  stateDir: string,
  agentId: string,
  now: string,
  skipped: Skipped[],
): { readonly messages: number; readonly cards: number; readonly transcript: PlannedTranscript | null } {
  const indexPath = join(stateDir, "agents", agentId, "sessions", "sessions.json");
  const index = readSessionIndex(stateDir, indexPath, skipped);
  if (index === undefined) return { messages: 0, cards: 0, transcript: null };
  const messages: PlannedMessage[] = [];
  const turns: PlannedTurn[] = [];
  const reactions: PlannedReaction[] = [];
  let sourceMessages = 0;
  let sourceCards = 0;
  for (const [key, value] of Object.entries(index)) {
    if (!isPlainObject(value) || typeof value.sessionId !== "string") {
      skipped.push({ kind: "transcript", sourceId: oneLine(key), reason: "session id is missing" });
      continue;
    }
    const transcript = sessionFile(stateDir, agentId, value.sessionId);
    if (transcript === undefined) {
      skipped.push({ kind: "transcript", sourceId: oneLine(key), reason: "session id is missing" });
      continue;
    }
    const kind = sessionKind(key);
    if (kind === null) {
      skipped.push({ kind: "transcript", sourceId: oneLine(key), reason: "session kind not imported" });
      continue;
    }
    const lines = readSessionLines(transcript, key, skipped);
    if (lines === null) continue;
    const read = readTranscript(lines, { botId: agentId, key, kind, name: basename(transcript) }, now);
    sourceMessages += read.sourceMessages;
    sourceCards += read.sourceCards;
    messages.push(...read.messages);
    turns.push(...read.turns);
    reactions.push(...read.reactions);
    skipped.push(...read.skipped);
  }
  const transcript = messages.length === 0 && turns.length === 0 ? null : { botId: agentId, messages, turns, reactions };
  return { messages: sourceMessages, cards: sourceCards, transcript };
}

function readSessionIndex(stateDir: string, file: string, skipped: Skipped[]): Record<string, unknown> | undefined {
  let info;
  try {
    info = lstatSync(file);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
  const sourceId = posixRelative(stateDir, file);
  if (info.isSymbolicLink()) {
    skipped.push({ kind: "symlink", sourceId, reason: "not followed" });
    return undefined;
  }
  if (!info.isFile()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    skipped.push({ kind: "transcript", sourceId: basename(file), reason: "not JSON" });
    return undefined;
  }
  if (!isPlainObject(parsed)) {
    skipped.push({ kind: "transcript", sourceId: basename(file), reason: "not JSON" });
    return undefined;
  }
  return parsed;
}

function sessionFile(stateDir: string, agentId: string, sessionId: string): string | undefined {
  if (sessionId.length === 0 || sessionId.includes("\0") || sessionId.includes("/") || sessionId.includes("\\") || sessionId.includes("..")) {
    return undefined;
  }
  const root = join(stateDir, "agents", agentId, "sessions");
  const absolute = join(root, `${sessionId}.jsonl`);
  if (!isInsideDirectory(root, absolute)) return undefined;
  return absolute;
}

function readSessionLines(file: string, sessionKey: string, skipped: Skipped[]): readonly string[] | null {
  let info;
  try {
    info = lstatSync(file);
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      skipped.push({ kind: "transcript", sourceId: oneLine(sessionKey), reason: "missing" });
      return null;
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    skipped.push({ kind: "symlink", sourceId: basename(file), reason: "not followed" });
    return null;
  }
  if (!info.isFile()) return null;
  return readFileSync(file, "utf8").split("\n");
}

function readJobs(stateDir: string, skipped: Skipped[]): number {
  const file = join(stateDir, "cron", "jobs.json");
  let info;
  try {
    info = lstatSync(file);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return 0;
    throw error;
  }
  if (info.isSymbolicLink()) {
    skipped.push({ kind: "symlink", sourceId: "cron/jobs.json", reason: "not followed" });
    return 0;
  }
  if (!info.isFile()) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    skipped.push({ kind: "routine", sourceId: "cron/jobs.json", reason: "not JSON" });
    return 0;
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.jobs)) return 0;
  let count = 0;
  for (const job of parsed.jobs) {
    if (!isPlainObject(job) || typeof job.id !== "string" || job.id.length === 0) continue;
    count += 1;
    skipped.push({
      kind: "routine",
      sourceId: oneLine(job.id),
      reason: job.system === true ? "system job left out" : "routine not imported",
    });
  }
  return count;
}

function collectCredentials(stateDir: string, seen: Set<string>, skipped: Skipped[]): void {
  walk(stateDir);
  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return;
      throw error;
    }
    for (const entry of entries) {
      if (entry.name.includes("\0")) continue;
      const absolute = join(dir, entry.name);
      if (!isInsideDirectory(stateDir, absolute)) continue;
      const rel = posixRelative(stateDir, absolute);
      if (entry.isSymbolicLink()) {
        if (isCredentialPath(rel)) noteCredential(seen, skipped, rel);
        continue;
      }
      if (entry.isDirectory()) {
        if (entry.name === "credentials" || isCredentialPath(rel)) {
          noteTree(absolute, stateDir, seen, skipped);
          continue;
        }
        walk(absolute);
        continue;
      }
      if (entry.isFile() && isCredentialPath(rel)) noteCredential(seen, skipped, rel);
    }
  }
}

function noteTree(dir: string, stateDir: string, seen: Set<string>, skipped: Skipped[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return;
    throw error;
  }
  if (entries.length === 0) {
    noteCredential(seen, skipped, posixRelative(stateDir, dir));
    return;
  }
  for (const entry of entries) {
    const absolute = join(dir, entry.name);
    if (!isInsideDirectory(stateDir, absolute)) continue;
    const rel = posixRelative(stateDir, absolute);
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      noteTree(absolute, stateDir, seen, skipped);
      continue;
    }
    noteCredential(seen, skipped, rel);
  }
}

function collectStateMedia(stateDir: string, seen: Set<string>, credentials: Set<string>, skipped: Skipped[]): number {
  const root = join(stateDir, "media");
  let info;
  try {
    info = lstatSync(root);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return 0;
    throw error;
  }
  if (info.isSymbolicLink()) {
    skipped.push({ kind: "symlink", sourceId: "media", reason: "not followed" });
    return 0;
  }
  if (!info.isDirectory()) return 0;
  let count = 0;
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relativePath = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      const sourceId = `media/${relativePath}`;
      const absolute = join(dir, entry.name);
      if (!isInsideDirectory(root, absolute)) continue;
      if (entry.isSymbolicLink()) {
        skipped.push({ kind: "symlink", sourceId, reason: "not followed" });
        continue;
      }
      if (entry.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isCredentialPath(sourceId)) {
        noteCredential(credentials, skipped, sourceId);
        continue;
      }
      if (seen.has(absolute)) continue;
      seen.add(absolute);
      count += 1;
      skipped.push({ kind: "media", sourceId, reason: "media not imported" });
    }
  };
  walk(root, "");
  return count;
}

function noteCredential(seen: Set<string>, skipped: Skipped[], relativePath: string): void {
  if (seen.has(relativePath)) return;
  seen.add(relativePath);
  skipped.push({ kind: "credential", sourceId: relativePath, reason: "not copied" });
}

function listTree(root: string): ListedPath[] {
  const found: ListedPath[] = [];
  walk(root, "");
  return found;

  function walk(dir: string, prefix: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.length === 0 || entry.name === "." || entry.name === ".." || entry.name.includes("\0")) continue;
      const relativePath = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      if (relativePath.split("/").includes("..")) continue;
      const absolute = join(dir, entry.name);
      if (!isInsideDirectory(root, absolute)) continue;
      if (entry.isSymbolicLink()) {
        found.push({ relative: relativePath, absolute, kind: "symlink" });
        continue;
      }
      if (entry.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (entry.isFile()) found.push({ relative: relativePath, absolute, kind: "file" });
    }
  }
}

function readConfig(stateDir: string): {
  readonly defaultId: string | undefined;
  readonly defaults: { readonly workspace: string | undefined; readonly model: readonly string[] };
  readonly agents: readonly unknown[];
} {
  const file = join(stateDir, "openclaw.json");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") throw new Error("openclaw.json is missing", { cause: error });
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("openclaw.json is not JSON");
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.agents) || !Array.isArray(parsed.agents.list)) {
    throw new Error("openclaw.json has no agents");
  }
  const defaults = isPlainObject(parsed.agents.defaults) ? parsed.agents.defaults : {};
  const workspace = typeof defaults.workspace === "string" && defaults.workspace.length > 0 ? defaults.workspace : undefined;
  const model = "model" in defaults ? (readModel(defaults.model) ?? []) : [];
  const defaultId = typeof parsed.agents.defaultId === "string" ? parsed.agents.defaultId : undefined;
  return { defaultId, defaults: { workspace, model }, agents: parsed.agents.list };
}

function isCredentialPath(relativePath: string): boolean {
  const parts = relativePath.split("/");
  if (parts.includes("credentials") || parts.includes("mcp-oauth")) return true;
  const name = parts[parts.length - 1];
  return name !== undefined && CREDENTIAL_NAMES.has(name);
}

function isUnderMediaDir(relativePath: string): boolean {
  const parts = relativePath.split("/");
  if (parts.length < 2) return false;
  return parts.slice(0, -1).includes("media");
}

function pathHasSymlink(root: string, target: string): boolean {
  const base = resolve(root);
  const rel = relative(base, resolve(target));
  if (rel.length === 0) return false;
  let current = base;
  for (const part of rel.split(sep)) {
    if (part.length === 0 || part === ".") continue;
    current = join(current, part);
    let info;
    try {
      info = lstatSync(current);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return false;
      throw error;
    }
    if (info.isSymbolicLink()) return true;
  }
  return false;
}

function posixRelative(root: string, target: string): string {
  return relative(root, target).split(sep).join("/");
}

function oneLine(value: string): string {
  const cleaned = value.replace(/[\r\n]/g, " ").slice(0, 200);
  return cleaned.length > 0 ? cleaned : "unknown";
}
