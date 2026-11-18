import {
  array,
  boolean,
  integer,
  nullable,
  object,
  oneOf,
  string,
  tagged,
  type Infer,
} from "./schema.js";

export const id = string({
  min: 1,
  max: 128,
  pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  message: "must be an id: letters, digits, and . _ : -",
});

/** A client-made key that lets the server apply a changing call once. */
export const idempotencyKey = id;

/** Server-wide event sequence, or a message's position in its conversation. */
export const seq = integer({ min: 0 });

export const count = integer({ min: 0 });

export const timestamp = string({
  pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
  message: "must be an ISO 8601 date and time",
});

export const base64url = string({
  min: 1,
  max: 1024,
  pattern: /^[A-Za-z0-9_-]+$/,
  message: "must be base64url without padding",
});

export const label = string({ min: 1, max: 200 });
export const text = string({ max: 1_000_000 });
export const filePath = string({ min: 1, max: 1024 });
export const url = string({ min: 1, max: 2048, pattern: /^https?:\/\/\S+$/, message: "must be an http or https URL" });
export const modelId = string({ min: 1, max: 200 });
export const effort = string({ min: 1, max: 32 });
export const emoji = string({ min: 1, max: 32 });

/** Required wherever Full access is chosen (spec 0027 §2.6). */
export const fullAccessConfirmation = oneOf(["full-access"]);

export const PERMISSION_MODES = ["read-only", "guarded", "workspace", "full"] as const;
export const permissionMode = oneOf(PERMISSION_MODES);
export type PermissionMode = Infer<typeof permissionMode>;

export const chainEntry = object({ account: id, model: modelId });
export type ChainEntry = Infer<typeof chainEntry>;

/** One primary and up to 8 fallbacks; a new bot may start with none. */
export const MAX_CHAIN_ENTRIES = 9;
export const chain = array(chainEntry, { max: MAX_CHAIN_ENTRIES });

export const appearance = object(
  {},
  {
    emoji,
    color: string({ pattern: /^#[0-9A-Fa-f]{6}$/, message: "must be a #rrggbb colour" }),
    avatar: id,
    role: label,
  },
);
export type Appearance = Infer<typeof appearance>;

export const allowlist = array(string({ min: 1, max: 500 }), { max: 500 });

export const bot = object({
  id,
  name: label,
  appearance,
  orchestrator: boolean,
  chain,
  effort: nullable(effort),
  permission: nullable(permissionMode),
  allowlist,
  device: nullable(id),
  createdAt: timestamp,
});
export type Bot = Infer<typeof bot>;

export const CONVERSATION_KINDS = ["main", "briefing", "group", "worker"] as const;

export const conversation = object({
  id,
  bot: id,
  kind: oneOf(CONVERSATION_KINDS),
  title: nullable(label),
  model: nullable(chainEntry),
  effort: nullable(effort),
  permission: nullable(permissionMode),
  lastSeq: seq,
  readSeq: seq,
  unread: count,
});
export type Conversation = Infer<typeof conversation>;

export const attachment = object({
  media: id,
  name: label,
  type: string({ min: 1, max: 200 }),
  size: count,
});
export type Attachment = Infer<typeof attachment>;

const messageCommon = {
  id,
  conversation: id,
  seq,
  turn: nullable(id),
  createdAt: timestamp,
  replaced: boolean,
};

export const STEP_STATUSES = ["running", "done", "failed", "denied"] as const;

export const message = tagged("kind", {
  user: object({ ...messageCommon, text, attachments: array(attachment, { max: 20 }) }),
  assistant: object({
    ...messageCommon,
    text,
    post: oneOf(["reply", "progress", "file"]),
    attachments: array(attachment, { max: 20 }),
    model: nullable(chainEntry),
  }),
  step: object({
    ...messageCommon,
    tool: label,
    status: oneOf(STEP_STATUSES),
    summary: text,
    narration: nullable(text),
  }),
  event: object({ ...messageCommon, type: label, text }),
  card: object({ ...messageCommon, text, routine: nullable(id) }),
});
export type Message = Infer<typeof message>;

export const TURN_TRIGGERS = ["user", "worker", "bot", "routine", "retry"] as const;
export const TURN_STATES = ["queued", "running", "done", "error", "stopped", "interrupted"] as const;

export const attempt = object({
  account: id,
  accountLabel: label,
  model: modelId,
  outcome: oneOf(["answered", "failed", "skipped"]),
  error: nullable(text),
});
export type Attempt = Infer<typeof attempt>;

export const turn = object({
  id,
  conversation: id,
  trigger: oneOf(TURN_TRIGGERS),
  state: oneOf(TURN_STATES),
  status: nullable(label),
  attempts: array(attempt, { max: 100 }),
  partial: nullable(object({ message: id, text })),
  startedAt: timestamp,
  endedAt: nullable(timestamp),
});
export type Turn = Infer<typeof turn>;

export const approval = object({
  id,
  bot: id,
  conversation: nullable(id),
  tool: label,
  summary: text,
  detail: text,
  expiresAt: timestamp,
  state: oneOf(["pending", "allowed", "denied", "expired"]),
  decidedBy: nullable(id),
  decidedAt: nullable(timestamp),
});
export type Approval = Infer<typeof approval>;

export const HTTP_PROVIDERS = ["anthropic", "openai", "google", "xai", "openrouter", "openai-compatible"] as const;
export const AGENT_ENGINES = ["claude", "codex"] as const;
export const ACCOUNT_STATUSES = ["ok", "needs-sign-in", "unusable", "unknown"] as const;

const accountCommon = {
  id,
  label,
  status: oneOf(ACCOUNT_STATUSES),
  skipUntil: nullable(timestamp),
  error: nullable(text),
};

/** An account as clients see it: never the secret. */
export const account = tagged("kind", {
  "api-key": object({ ...accountCommon, provider: oneOf(HTTP_PROVIDERS), baseUrl: nullable(url) }),
  subscription: object({ ...accountCommon, engine: oneOf(AGENT_ENGINES) }),
});
export type Account = Infer<typeof account>;

export const modelInfo = object({
  id: modelId,
  label: nullable(label),
  efforts: array(effort, { max: 16 }),
  contextWindow: nullable(integer({ min: 1 })),
  images: boolean,
});
export type ModelInfo = Infer<typeof modelInfo>;

const modelListCommon = {
  account: id,
  models: array(modelInfo, { max: 2000 }),
  builtIn: boolean,
  fetchedAt: nullable(timestamp),
};

/** A failed or stale list carries its reason, never a bare empty list. */
export const modelList = tagged("state", {
  fresh: object(modelListCommon),
  refreshing: object(modelListCommon),
  stale: object({ ...modelListCommon, reason: text }),
  failed: object({ ...modelListCommon, error: text }),
});
export type ModelList = Infer<typeof modelList>;

export const settings = object({
  permission: permissionMode,
  effort: nullable(effort),
  device: nullable(id),
  folder: nullable(filePath),
});
export type Settings = Infer<typeof settings>;

export const DEVICE_KINDS = ["primary", "joined", "ssh", "client"] as const;

export const device = object({
  id,
  name: label,
  kind: oneOf(DEVICE_KINDS),
  pairedAt: nullable(timestamp),
  lastSeenAt: nullable(timestamp),
  revoked: boolean,
});
export type Device = Infer<typeof device>;

export const botFile = object({ path: filePath, size: count, modifiedAt: timestamp });
export type BotFile = Infer<typeof botFile>;

export const NOTICE_KINDS = ["reply", "failed", "worker", "input", "approval"] as const;
