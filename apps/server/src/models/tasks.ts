import type { DatabaseSync } from "node:sqlite";
import {
  TASK_TIERS,
  chain,
  chainEntry,
  parse,
  taskTier,
  type ChainEntry,
  type TaskModels,
  type TaskPatch,
  type TaskTier,
  type TaskTierName,
} from "@chaeyn/maru-protocol";
import { object, nullable } from "@chaeyn/maru-protocol";
import { appendEvent } from "../db/database.js";
import { text, textOrNull, type Row } from "../db/rows.js";
import { modelAcceptsImages } from "../media/attach.js";
import { MethodError } from "../protocol/errors.js";
import { MODEL_TOOLS } from "../tools/catalog.js";
import { decorateModel } from "./catalog.js";
import { manifestChatDefault } from "./chat-default.js";
import { closestEffort, familyRank, pickRoles, strengthOf } from "./rank.js";

const USABLE_STATUS = new Set(["ok", "signed-in", "unknown", "usage-limit-reached"]);
const CHANGE_LIMIT = 500;

const storedTasks = object(
  {
    default: taskTier,
    fast: taskTier,
    standard: taskTier,
    deep: taskTier,
    visual: taskTier,
  },
  { image: nullable(chainEntry) },
);

type StoredTasks = {
  default: TaskTier;
  fast: TaskTier;
  standard: TaskTier;
  deep: TaskTier;
  visual: TaskTier;
  image?: ChainEntry | null;
};

type Role = "fast" | "standard" | "deep" | "visual";

type Listed = {
  readonly account: string;
  readonly id: string;
  readonly effort: string | null;
  readonly images: boolean;
  readonly strength: number;
};

type AccountPicks = {
  readonly account: string;
  readonly fast: Listed;
  readonly standard: Listed;
  readonly deep: Listed;
  readonly visual: Listed | null;
};

export type ResolvedTurn = {
  readonly chain: ChainEntry[];
  readonly effort: string | null;
};

export function emptyTaskModels(): TaskModels {
  return present(emptyStored());
}

export function readTaskModels(db: DatabaseSync): TaskModels {
  return present(readStored(db) ?? emptyStored());
}

export function syncTaskModels(db: DatabaseSync, now: string): boolean {
  const stored = readStored(db) ?? emptyStored();
  const listed = loadListed(db);
  const picks = accountPicks(listed);
  const next = pack({
    ...stored,
    default: nextTier(stored.default, "default", picks, listed, false),
    fast: nextTier(stored.fast, "fast", picks, listed, false),
    standard: nextTier(stored.standard, "standard", picks, listed, false),
    deep: nextTier(stored.deep, "deep", picks, listed, false),
    visual: nextTier(stored.visual, "visual", picks, listed, false),
  });
  if (sameStored(stored, next)) return false;
  writeTasks(db, next);
  appendEvent(db, { type: "settings", ref: "defaults", createdAt: now });
  return true;
}

export function applyTaskUpdate(db: DatabaseSync, patch: TaskPatch): boolean {
  const stored = readStored(db) ?? emptyStored();
  const current = stored[patch.tier];
  const nextTierValue = patch.reset === true ? resetTier(db, patch.tier) : editedTier(db, current, patch);
  const next = pack({ ...stored, [patch.tier]: nextTierValue });
  if (sameStored(stored, next)) return false;
  writeTasks(db, next);
  return true;
}

export function applyImageModel(db: DatabaseSync, image: ChainEntry | null): boolean {
  if (image !== null) requireChoice(db, image);
  const stored = readStored(db) ?? emptyStored();
  const next = pack({ ...stored, ...(image === null ? {} : { image }) });
  if (sameStored(stored, next)) return false;
  writeTasks(db, next);
  return true;
}

export function rememberChatModel(db: DatabaseSync, entry: ChainEntry, now: string): boolean {
  const stored = readStored(db) ?? emptyStored();
  if (!stored.default.followChat || stored.default.source !== "auto") return false;
  if (sameEntry(stored.default.model, entry)) return false;
  const next = pack({
    ...stored,
    default: {
      ...stored.default,
      model: { account: entry.account, model: entry.model },
      effort: choiceEffort(db, entry),
      change: null,
    },
  });
  if (sameStored(stored, next)) return false;
  writeTasks(db, next);
  appendEvent(db, { type: "settings", ref: "defaults", createdAt: now });
  return true;
}

export function resolveTurn(db: DatabaseSync, conversationId: string): ResolvedTurn {
  const row = db.prepare("SELECT bot_id, model_override, effort FROM conversations WHERE id = ?").get(conversationId);
  if (row === undefined) return { chain: [], effort: null };
  const tasks = readStored(db) ?? emptyStored();
  const botId = text(row, "bot_id");
  const bot = db.prepare("SELECT fallback_chain, effort, model_tier FROM bots WHERE id = ?").get(botId);
  const botEffort = bot === undefined ? null : textOrNull(bot, "effort");
  const conversationEffort = textOrNull(row, "effort");
  const override = overrideOf(row);
  const base = baseChain(db, tasks, conversationId, bot, override !== null);
  let chain = dedupe(override === null ? base.chain : [override, ...base.chain]);
  let effort = conversationEffort ?? botEffort ?? base.effort ?? settingsEffort(db);
  if (latestHasImage(db, conversationId)) {
    const head = chain[0];
    const visual = chainOf(tasks.visual);
    const visualHead = visual[0];
    if (
      head !== undefined &&
      !modelAcceptsImages(head.model) &&
      visualHead !== undefined &&
      modelAcceptsImages(visualHead.model)
    ) {
      chain = visual;
      if (conversationEffort === null) effort = tasks.visual.effort ?? settingsEffort(db);
    }
  }
  const head = chain[0];
  const fallback = chainOf(tasks.default);
  const fallbackHead = fallback[0];
  if (
    head !== undefined &&
    !accountExists(db, head.account) &&
    JSON.stringify(chain) !== JSON.stringify(fallback) &&
    fallbackHead !== undefined &&
    accountExists(db, fallbackHead.account)
  ) {
    chain = fallback;
    if (conversationEffort === null && botEffort === null) effort = tasks.default.effort ?? settingsEffort(db);
  }
  return { chain, effort };
}

export function backgroundTarget(
  db: DatabaseSync,
): { readonly account: string; readonly model: string; readonly effort: string | null } | null {
  const fast = (readStored(db) ?? emptyStored()).fast;
  if (fast.model === null) return null;
  return { account: fast.model.account, model: fast.model.model, effort: fast.effort };
}

export function effortFor(db: DatabaseSync, conversationId: string): string | null {
  return resolveTurn(db, conversationId).effort;
}

export function resolveWorkerModel(db: DatabaseSync, model: string | null | undefined): string | null | undefined {
  if (model === null || model === undefined) return model;
  if (!(TASK_TIERS as readonly string[]).includes(model)) return model;
  const tier = model as TaskTierName;
  const picked = (readStored(db) ?? emptyStored())[tier].model;
  if (picked === null) throw new MethodError("invalid_params", `the ${tier} task model is not set`);
  return picked.model;
}

export function resolveWorkerRun(
  db: DatabaseSync,
  model: string,
  botId: string | null | undefined,
): { readonly model: string; readonly effort: string | null } {
  const resolved = resolveWorkerModel(db, model) ?? model;
  const tier = (TASK_TIERS as readonly string[]).includes(model) ? (readStored(db) ?? emptyStored())[model as TaskTierName].effort : null;
  const bot = botId === null || botId === undefined ? undefined : db.prepare("SELECT effort FROM bots WHERE id = ?").get(botId);
  const botEffort = bot === undefined ? null : textOrNull(bot, "effort");
  return { model: resolved, effort: tier ?? botEffort ?? settingsEffort(db) };
}

function baseChain(
  db: DatabaseSync,
  tasks: StoredTasks,
  conversationId: string,
  bot: Row | undefined,
  hasOverride: boolean,
): { readonly chain: ChainEntry[]; readonly effort: string | null } {
  const running = db
    .prepare(
      `SELECT id, trigger, routine_id FROM turns
       WHERE conversation_id = ? AND status = 'running'
       ORDER BY started_at DESC LIMIT 1`,
    )
    .get(conversationId);
  if (!hasOverride && running !== undefined && text(running, "trigger") === "wake" && isCheckIn(db, text(running, "id"))) {
    const fast = chainOf(tasks.fast);
    if (fast.length > 0) return { chain: fast, effort: tasks.fast.effort };
  }
  if (!hasOverride && db.prepare("SELECT 1 FROM conversations WHERE id = ? AND kind = 'quick'").get(conversationId) !== undefined) {
    const fast = chainOf(tasks.fast);
    if (fast.length > 0) return { chain: fast, effort: tasks.fast.effort };
  }
  const routineId = running === undefined ? null : textOrNull(running, "routine_id");
  if (routineId !== null) {
    const routine = db.prepare("SELECT model_tier FROM routines WHERE id = ?").get(routineId);
    const tier = routine === undefined ? null : tierName(textOrNull(routine, "model_tier"));
    if (tier !== null) {
      const chain = chainOf(tasks[tier]);
      if (chain.length > 0) return { chain, effort: tasks[tier].effort };
    }
  }
  const concrete = bot === undefined ? [] : botChain(text(bot, "fallback_chain"));
  if (concrete.length > 0) return { chain: concrete, effort: null };
  const named = bot === undefined ? null : tierName(textOrNull(bot, "model_tier"));
  if (named !== null) {
    const chain = chainOf(tasks[named]);
    if (chain.length > 0) return { chain, effort: tasks[named].effort };
  }
  const fallback = chainOf(tasks.default);
  if (fallback.length > 0) return { chain: fallback, effort: tasks.default.effort };
  return { chain: [], effort: null };
}

function isCheckIn(db: DatabaseSync, turnId: string): boolean {
  return db.prepare("SELECT 1 FROM wakes WHERE turn_id = ? AND kind = 'check-in' LIMIT 1").get(turnId) !== undefined;
}

function overrideOf(row: Row): ChainEntry | null {
  const raw = textOrNull(row, "model_override");
  if (raw === null) return null;
  const parsed = parse(chainEntry, JSON.parse(raw) as unknown);
  if (!parsed.ok) throw new Error("stored model override does not match the protocol");
  return parsed.value;
}

function botChain(raw: string): ChainEntry[] {
  const parsed = parse(chain, JSON.parse(raw) as unknown);
  if (!parsed.ok) throw new Error("stored fallback_chain does not match the protocol");
  return [...parsed.value];
}

function tierName(value: string | null): TaskTierName | null {
  if (value === null) return null;
  if ((TASK_TIERS as readonly string[]).includes(value)) return value as TaskTierName;
  throw new Error("stored model_tier does not match the protocol");
}

function chainOf(tier: TaskTier): ChainEntry[] {
  return dedupe([...(tier.model === null ? [] : [tier.model]), ...tier.chain]);
}

function latestHasImage(db: DatabaseSync, conversationId: string): boolean {
  const row = db
    .prepare(
      `SELECT data FROM messages
       WHERE conversation_id = ? AND kind = 'user' AND replaced_by IS NULL
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(conversationId);
  if (row === undefined) return false;
  const raw = textOrNull(row, "data");
  if (raw === null) return false;
  try {
    const data = JSON.parse(raw) as unknown;
    if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
    const attachments = (data as { attachments?: unknown }).attachments;
    if (!Array.isArray(attachments)) return false;
    return attachments.some((item) => {
      if (typeof item !== "object" || item === null) return false;
      const type = (item as { type?: unknown }).type;
      return typeof type === "string" && type.startsWith("image/");
    });
  } catch {
    return false;
  }
}

function accountExists(db: DatabaseSync, id: string): boolean {
  return db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(id) !== undefined;
}

function settingsEffort(db: DatabaseSync): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'effort'").get();
  if (row === undefined) return null;
  try {
    const value = JSON.parse(text(row, "value")) as unknown;
    return typeof value === "string" && value.length > 0 && value.length <= 32 ? value : null;
  } catch {
    return null;
  }
}

function chatOrder(ordered: Listed[], listed: readonly Listed[], tier: TaskTierName): Listed[] {
  if (tier !== "default") return ordered;
  const slug = manifestChatDefault()?.slug;
  if (slug === undefined) return ordered;
  const match = listed.find((model) => model.id === slug);
  if (match === undefined) return ordered;
  const rest = ordered.filter((model) => model.account !== match.account || model.id !== match.id);
  return [match, ...rest];
}

function resetTier(db: DatabaseSync, tier: TaskTierName): TaskTier {
  const listed = loadListed(db);
  const ordered = chatOrder(orderFor(accountPicks(listed), listed, roleOf(tier)), listed, tier);
  const filled = fill(emptyTier(tier === "default"), ordered);
  return { ...filled, followChat: tier === "default", change: null, source: "auto" };
}

function editedTier(db: DatabaseSync, current: TaskTier, patch: TaskPatch): TaskTier {
  let manual = false;
  let model = current.model;
  let effort = current.effort;
  let chainEntries = current.chain;
  let followChat = current.followChat;
  if (patch.model !== undefined) {
    if (patch.model === null) {
      model = null;
      effort = patch.effort === undefined ? null : patch.effort;
    } else {
      const picked = requireChoice(db, patch.model);
      model = { account: patch.model.account, model: patch.model.model };
      effort = patch.effort === undefined ? picked : patch.effort;
    }
    manual = true;
  } else if (patch.effort !== undefined) {
    effort = patch.effort;
    manual = true;
  }
  if (patch.chain !== undefined) {
    for (const entry of patch.chain) requireChoice(db, entry);
    chainEntries = patch.chain.map((entry) => ({ account: entry.account, model: entry.model }));
    manual = true;
  }
  if (model !== null) chainEntries = chainEntries.filter((entry) => !sameEntry(entry, model));
  if (patch.followChat !== undefined) followChat = patch.followChat;
  return {
    model,
    effort,
    chain: dedupe(chainEntries).slice(0, 8),
    source: manual ? "manual" : current.source,
    change: manual ? null : current.change,
    followChat,
  };
}

function requireChoice(db: DatabaseSync, entry: ChainEntry): string | null {
  if (db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(entry.account) === undefined) {
    throw new MethodError("not_found", `no account ${entry.account}`);
  }
  const rows = db.prepare("SELECT model_id, effort_levels FROM models WHERE account_id = ?").all(entry.account);
  if (rows.length === 0) return choiceEffort(db, entry);
  const match = rows.find((row) => text(row, "model_id") === entry.model);
  if (match === undefined) {
    throw new MethodError("invalid_params", `${entry.model} is not in the model list for ${entry.account}`);
  }
  return closestEffort(decorateModel({
    id: entry.model,
    label: null,
    efforts: effortLevels(text(match, "effort_levels")),
    contextWindow: null,
  }).efforts);
}

function choiceEffort(db: DatabaseSync, entry: ChainEntry): string | null {
  const row = db
    .prepare("SELECT effort_levels FROM models WHERE account_id = ? AND model_id = ?")
    .get(entry.account, entry.model);
  const stored = row === undefined ? [] : effortLevels(text(row, "effort_levels"));
  return closestEffort(decorateModel({ id: entry.model, label: null, efforts: stored, contextWindow: null }).efforts);
}

function nextTier(
  stored: TaskTier,
  tier: TaskTierName,
  picks: readonly AccountPicks[],
  listed: readonly Listed[],
  full: boolean,
): TaskTier {
  const ordered = chatOrder(orderFor(picks, listed, roleOf(tier)), listed, tier);
  if (full) {
    const filled = fill(emptyTier(tier === "default"), ordered);
    return { ...filled, followChat: tier === "default" };
  }
  const primary = stored.model;
  const primaryOk = primary !== null && usable(primary, listed);
  if (stored.source === "manual" && (primary === null || primaryOk)) {
    const chainEntries = stored.chain.filter((entry) => usable(entry, listed));
    const dropped = stored.chain.filter((entry) => !usable(entry, listed));
    return {
      ...copyTier(stored),
      chain: chainEntries.map(copyEntry),
      change: dropped.length > 0 ? dropChange(dropped) : stored.change,
    };
  }
  if (primary !== null && primaryOk) {
    const chainEntries = ordered
      .filter((model) => model.account !== primary.account)
      .map((model) => ({ account: model.account, model: model.id }));
    return { ...copyTier(stored), chain: dedupe(chainEntries).slice(0, 8) };
  }
  return fill(stored, ordered);
}

function fill(previous: TaskTier, ordered: readonly Listed[]): TaskTier {
  const primary = ordered[0] ?? null;
  const model = primary === null ? null : { account: primary.account, model: primary.id };
  const changed = previous.model !== null && !sameEntry(previous.model, model);
  return {
    model,
    effort: primary?.effort ?? null,
    chain: ordered.slice(1).map((item) => ({ account: item.account, model: item.id })).slice(0, 8),
    source: "auto",
    change: changed ? switchChange(previous.model.model, model?.model ?? null) : null,
    followChat: previous.followChat,
  };
}

function usable(entry: ChainEntry, listed: readonly Listed[]): boolean {
  return listed.some((model) => model.account === entry.account && model.id === entry.model);
}

function orderFor(picks: readonly AccountPicks[], listed: readonly Listed[], role: Role): Listed[] {
  if (role === "standard") {
    const primary = globalStandard(listed);
    if (primary === null) return [];
    const rest = picks
      .map((pick) => pick.standard)
      .filter((model) => model.account !== primary.account)
      .sort((left, right) => right.strength - left.strength || left.account.localeCompare(right.account));
    return [primary, ...rest];
  }
  const models = picks.map((pick) => pick[role]).filter((model): model is Listed => model !== null);
  models.sort((left, right) => {
    const delta = role === "fast" ? left.strength - right.strength : right.strength - left.strength;
    return delta || left.account.localeCompare(right.account);
  });
  return models;
}

function globalStandard(listed: readonly Listed[]): Listed | null {
  if (listed.length === 0) return null;
  const best = new Map<number, Listed>();
  for (const model of listed) {
    const rank = familyRank(model.id);
    const current = best.get(rank);
    if (
      current === undefined ||
      model.strength > current.strength ||
      (model.strength === current.strength && model.account < current.account)
    ) {
      best.set(rank, model);
    }
  }
  const families = [...best.entries()].sort((left, right) => right[0] - left[0]);
  return families[Math.floor((families.length - 1) / 2)]?.[1] ?? null;
}

function roleOf(tier: TaskTierName): Role {
  return tier === "default" ? "standard" : tier;
}

function accountPicks(listed: readonly Listed[]): AccountPicks[] {
  const byAccount = new Map<string, Listed[]>();
  for (const model of listed) {
    const group = byAccount.get(model.account) ?? [];
    group.push(model);
    byAccount.set(model.account, group);
  }
  const picks: AccountPicks[] = [];
  for (const [account, models] of byAccount) {
    const roles = pickRoles(models.map((model) => ({ id: model.id, images: model.images })));
    const deep = models.find((model) => model.id === roles.deep);
    const standard = models.find((model) => model.id === roles.standard);
    const fast = models.find((model) => model.id === roles.fast);
    if (deep === undefined || standard === undefined || fast === undefined) continue;
    picks.push({
      account,
      deep,
      standard,
      fast,
      visual: roles.visual === null ? null : models.find((model) => model.id === roles.visual) ?? null,
    });
  }
  picks.sort((left, right) => left.account.localeCompare(right.account));
  return picks;
}

function loadListed(db: DatabaseSync): Listed[] {
  const rows = db
    .prepare(
      `SELECT a.id AS account_id, a.status AS status, m.model_id AS model_id, m.effort_levels AS effort_levels
       FROM accounts a
       JOIN models m ON m.account_id = a.id
       ORDER BY a.id, m.model_id`,
    )
    .all();
  const listed: Listed[] = [];
  for (const row of rows) {
    if (!USABLE_STATUS.has(text(row, "status"))) continue;
    const id = text(row, "model_id");
    const decorated = decorateModel({
      id,
      label: null,
      efforts: effortLevels(text(row, "effort_levels")),
      contextWindow: null,
    });
    listed.push({
      account: text(row, "account_id"),
      id,
      effort: closestEffort(decorated.efforts),
      images: decorated.images,
      strength: strengthOf(id),
    });
  }
  return listed;
}

function effortLevels(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function emptyTier(followChat: boolean): TaskTier {
  return { model: null, effort: null, chain: [], source: "auto", change: null, followChat };
}

function emptyStored(): StoredTasks {
  return {
    default: emptyTier(true),
    fast: emptyTier(false),
    standard: emptyTier(false),
    deep: emptyTier(false),
    visual: emptyTier(false),
  };
}

function present(stored: StoredTasks): TaskModels {
  const tasks: TaskModels = {
    default: copyTier(stored.default),
    fast: copyTier(stored.fast),
    standard: copyTier(stored.standard),
    deep: copyTier(stored.deep),
    visual: copyTier(stored.visual),
    imageTool: MODEL_TOOLS.some((tool) => tool.name === "generate_image" || tool.name === "edit_image"),
  };
  if (stored.image === undefined || stored.image === null) return tasks;
  return { ...tasks, image: copyEntry(stored.image) };
}

function readStored(db: DatabaseSync): StoredTasks | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'tasks'").get();
  if (row === undefined) return null;
  try {
    const parsed = parse(storedTasks, JSON.parse(text(row, "value")) as unknown);
    return parsed.ok ? pack(parsed.value) : null;
  } catch {
    return null;
  }
}

function writeTasks(db: DatabaseSync, stored: StoredTasks): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('tasks', ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(JSON.stringify(pack(stored)));
}

function pack(stored: StoredTasks): StoredTasks {
  const packed: StoredTasks = {
    default: copyTier(stored.default),
    fast: copyTier(stored.fast),
    standard: copyTier(stored.standard),
    deep: copyTier(stored.deep),
    visual: copyTier(stored.visual),
  };
  if (stored.image !== undefined && stored.image !== null) packed.image = copyEntry(stored.image);
  return packed;
}

function sameStored(left: StoredTasks, right: StoredTasks): boolean {
  return JSON.stringify(pack(left)) === JSON.stringify(pack(right));
}

function copyTier(tier: TaskTier): TaskTier {
  return {
    model: tier.model === null ? null : copyEntry(tier.model),
    effort: tier.effort,
    chain: tier.chain.map(copyEntry),
    source: tier.source,
    change: tier.change,
    followChat: tier.followChat,
  };
}

function copyEntry(entry: ChainEntry): ChainEntry {
  return { account: entry.account, model: entry.model };
}

function sameEntry(left: ChainEntry | null, right: ChainEntry | null): boolean {
  if (left === null || right === null) return left === right;
  return left.account === right.account && left.model === right.model;
}

function dedupe(entries: readonly ChainEntry[]): ChainEntry[] {
  const seen = new Set<string>();
  const chainEntries: ChainEntry[] = [];
  for (const entry of entries) {
    const key = `${entry.account}\n${entry.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chainEntries.push(copyEntry(entry));
  }
  return chainEntries;
}

function switchChange(from: string, to: string | null): string {
  const line = to === null
    ? `Switched from ${from} because the previous model is unavailable.`
    : `Switched from ${from} to ${to} because the previous model is unavailable.`;
  return line.length <= CHANGE_LIMIT ? line : line.slice(0, CHANGE_LIMIT);
}

function dropChange(entries: readonly ChainEntry[]): string {
  const line = `Dropped ${entries.map((entry) => entry.model).join(", ")} from the fallback chain because that account is unavailable.`;
  return line.length <= CHANGE_LIMIT ? line : line.slice(0, CHANGE_LIMIT);
}
