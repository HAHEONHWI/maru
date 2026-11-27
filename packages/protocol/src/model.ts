import {
  array,
  boolean,
  integer,
  jsonValue,
  jsonValueOf,
  nullable,
  number,
  object,
  oneOf,
  string,
  tagged,
  type Infer,
  type Schema,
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

export const IMPORT_SOURCES = ["claude-code", "codex", "grok-bot"] as const;
export const importSourceName = oneOf(IMPORT_SOURCES);
export type ImportSourceName = Infer<typeof importSourceName>;

export const IMPORT_STAGES = ["staging", "reading", "writing"] as const;
export const importStage = oneOf(IMPORT_STAGES);
export type ImportStage = Infer<typeof importStage>;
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

/** Shared model slots. A bot, routine, or worker may name one instead of a model id. */
export const TASK_TIERS = ["default", "fast", "standard", "deep", "visual"] as const;
export const taskTierName = oneOf(TASK_TIERS);
export type TaskTierName = Infer<typeof taskTierName>;

export const taskTier = object({
  model: nullable(chainEntry),
  effort: nullable(effort),
  chain: array(chainEntry, { max: MAX_CHAIN_ENTRIES - 1 }),
  source: oneOf(["auto", "manual"] as const),
  change: nullable(string({ max: 500 })),
  followChat: boolean,
});
export type TaskTier = Infer<typeof taskTier>;

/**
 * Task models returned by settings. `imageTool` is derived. `image` is omitted
 * until an image generation tool exists and a model is chosen for it.
 */
export const taskModels = object(
  {
    default: taskTier,
    fast: taskTier,
    standard: taskTier,
    deep: taskTier,
    visual: taskTier,
    imageTool: boolean,
  },
  { image: nullable(chainEntry) },
);
export type TaskModels = Infer<typeof taskModels>;

/** One tier change. `reset` returns that tier to automatic. */
export const taskPatch = object(
  { tier: taskTierName },
  {
    model: nullable(chainEntry),
    effort: nullable(effort),
    chain: array(chainEntry, { max: MAX_CHAIN_ENTRIES - 1 }),
    followChat: boolean,
    reset: boolean,
  },
);
export type TaskPatch = Infer<typeof taskPatch>;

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

/** Minutes between a bot's check-ins (spec 0037). */
export const checkInMinutes = integer({ min: 15, max: 1440 });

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
}, { checkIn: nullable(checkInMinutes), tier: nullable(taskTierName) });
export type Bot = Infer<typeof bot>;

export const CONVERSATION_KINDS = ["main", "briefing", "team", "worker"] as const;

export const TEAM_ROLES = ["leader", "member"] as const;
export const teamMember = object({
  bot: id,
  role: oneOf(TEAM_ROLES),
});
export type TeamMember = Infer<typeof teamMember>;
export const teamMembers = array(teamMember, { min: 2, max: 6 });

export const conversation = object(
  {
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
  },
  {
    /**
     * Time of the newest row that is not a step and not replaced; null for an
     * empty chat. Optional for older senders; Maru Server always sends it.
     */
    lastAt: nullable(timestamp),
    /** First line of that row, at most 200 characters. Sent with `lastAt`. */
    preview: nullable(string({ max: 200 })),
    members: teamMembers,
  },
);
export type Conversation = Infer<typeof conversation>;

/**
 * A path inside a folder artifact, relative to that folder. No leading slash,
 * no `..` or `.` segment, and no backslash. A name such as `..hidden` is allowed.
 */
export const artifactPath = string({
  min: 1,
  max: 1024,
  pattern: /^(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*(?:^|\/)\.(?:\/|$))(?!.*\\)(?!\/)[^/]+(?:\/[^/]+)*$/,
  message: "must be a relative path inside the folder",
});

/** One file of a folder artifact. `mediaId` is the stored bytes; `path` is where the page fetches it. */
export const artifactFile = object({
  path: artifactPath,
  mediaId: id,
  mimeType: string({ min: 1, max: 200 }),
  size: count,
});
export type ArtifactFile = Infer<typeof artifactFile>;

/** How many files one folder artifact may list. */
export const ARTIFACT_FILE_LIMIT = 200;

export const attachment = object(
  {
    media: id,
    name: label,
    type: string({ min: 1, max: 200 }),
    size: count,
  },
  {
    /**
     * Present only for a folder artifact. Omitted for a single file, so an older
     * app still accepts that message. An older app rejects a message that includes
     * this field until it is updated; the app ships before a server that sends it.
     */
    files: array(artifactFile, { min: 1, max: ARTIFACT_FILE_LIMIT }),
    /**
     * The document this file revises, when a bot sent Markdown as a document
     * (spec 0035). Omitted for a file artifact. An older app rejects a message
     * that includes this field until it is updated; the app ships first.
     */
    document: id,
  },
);
export type Attachment = Infer<typeof attachment>;

/** Who attached an artifact: the signed-in user, or a bot. */
export const artifactSender = tagged("kind", {
  user: object({}),
  bot: object({ id }),
});
export type ArtifactSender = Infer<typeof artifactSender>;

/**
 * One artifact in `artifact.list`. The fields are the stored attachment plus
 * where it sits, so an older app that never calls the method is unchanged.
 */
export const artifactListEntry = object({
  media: id,
  name: label,
  type: string({ min: 1, max: 200 }),
  size: count,
  conversation: id,
  message: id,
  sender: artifactSender,
  time: timestamp,
});
export type ArtifactListEntry = Infer<typeof artifactListEntry>;

const messageCommon = {
  id,
  conversation: id,
  seq,
  turn: nullable(id),
  createdAt: timestamp,
  replaced: boolean,
};

export const STEP_STATUSES = ["running", "done", "failed", "denied"] as const;

export const slug = string({
  min: 1,
  max: 32,
  pattern: /^[a-z0-9-]+$/,
  message: "must be a slug of lowercase letters, digits, and hyphens",
});

export const CONNECTION_STATES = [
  "loading",
  "connected",
  "needs_auth",
  "needs_permission",
  "error",
  "disabled",
] as const;
export const connectionState = oneOf(CONNECTION_STATES);
export type ConnectionState = Infer<typeof connectionState>;

export const CONNECT_REASONS = ["install", "sign-in", "permission"] as const;

export const CHOICE_KEYS = ["A", "B", "C", "D", "E", "F"] as const;
export const CHOICE_LABEL_MAX = 80;
export const choiceKey = oneOf(CHOICE_KEYS);
export type ChoiceKey = Infer<typeof choiceKey>;

const choiceQuestion = string({ min: 1, max: 500 });
const choiceLabel = string({ min: 1, max: CHOICE_LABEL_MAX });
const choiceDescription = string({ min: 1, max: 200 });

export const choiceOption = object({ key: choiceKey, label: choiceLabel }, { description: choiceDescription });
export type ChoiceOption = Infer<typeof choiceOption>;

/** How the person answered a choice card: a row, or a typed message instead (spec 0039). */
export const choiceAnswer = tagged("by", {
  option: object({ key: choiceKey }),
  text: object({}),
});
export type ChoiceAnswer = Infer<typeof choiceAnswer>;

/** A question with two to six options. The message's `text` carries a plain-text copy for older clients. */
export const choice = object(
  { question: choiceQuestion, options: array(choiceOption, { min: 2, max: 6 }) },
  { answer: choiceAnswer },
);
export type Choice = Infer<typeof choice>;

/** What `maru ask` sends: the server keys the options A, B, C, … in order. */
export const choiceRequest = object({
  question: choiceQuestion,
  options: array(object({ label: choiceLabel }, { description: choiceDescription }), { min: 2, max: 6 }),
});
export type ChoiceRequest = Infer<typeof choiceRequest>;

export const RUN_COMMAND_MAX = 4000;
export const RUN_REASON_MAX = 200;

const runCommandText = string({ min: 1, max: RUN_COMMAND_MAX });
const runReasonText = string({ min: 1, max: RUN_REASON_MAX });
const runBindingText = string({
  min: 64,
  max: 64,
  pattern: /^[0-9a-f]{64}$/,
  message: "must be a sha256 hex digest",
});

/** How a run card ended. Absent while the person has not answered (spec 0042). */
export const runOutcome = tagged("by", {
  ran: object({ exitCode: integer({ min: 0, max: 255 }) }),
  failed: object({ exitCode: integer({ min: 0, max: 255 }) }),
  dismissed: object({}),
});
export type RunOutcome = Infer<typeof runOutcome>;

/**
 * A command the person can run with one press. `text` carries a plain-text copy for older clients.
 * `device`, when present, is the device the command runs on in a terminal the person types into, and
 * `exec` is the id of that terminal while the command runs (`terminal.open` target `exec`).
 */
export const runCard = object(
  { command: runCommandText, reason: runReasonText, binding: runBindingText, approval: id },
  { outcome: runOutcome, device: id, exec: id },
);
export type RunCard = Infer<typeof runCard>;

/**
 * What `maru ask --run` sends. The server stores the binding hash of `command`. With `device`, the
 * command may be any program, and Run starts it in a terminal on that device.
 */
export const runRequest = object({ command: runCommandText, reason: runReasonText }, { device: id });
export type RunRequest = Infer<typeof runRequest>;

/**
 * One bot-to-bot back-and-forth. `bots` is the two bot ids, sorted, so every
 * client groups the same rows. Absent on a message to the person.
 */
export const exchange = object({
  id,
  bots: array(id, { min: 2, max: 2 }),
});
export type Exchange = Infer<typeof exchange>;

/** A direct-chat handoff shown in the source chat. `brief` is the text that was sent. */
export const handoffBrief = object({ bot: id, name: label, conversation: id }, { brief: text });
export type HandoffBrief = Infer<typeof handoffBrief>;

/** Where a handoff reply card opens. */
export const handoffLink = object({ bot: id, name: label, conversation: id });
export type HandoffLink = Infer<typeof handoffLink>;

export const message = tagged("kind", {
  user: object({ ...messageCommon, text, attachments: array(attachment, { max: 20 }) }, { replyTo: id, exchange }),
  assistant: object(
    {
      ...messageCommon,
      text,
      post: oneOf(["reply", "progress", "file"]),
      attachments: array(attachment, { max: 20 }),
      model: nullable(chainEntry),
    },
    { choice, exchange, run: runCard },
  ),
  step: object(
    {
      ...messageCommon,
      tool: label,
      status: oneOf(STEP_STATUSES),
      summary: text,
      narration: nullable(text),
    },
    { worker: id, exchange, arguments: text, result: text },
  ),
  event: object({ ...messageCommon, type: label, text }, { exchange, handoff: handoffBrief, forUser: boolean }),
  card: object(
    { ...messageCommon, text, routine: nullable(id) },
    { routineName: label, error: object({ code: label, message: text }), exchange, link: handoffLink },
  ),
  connect: object(
    {
      ...messageCommon,
      text,
      plugin: nullable(slug),
      connector: nullable(slug),
      label: nullable(slug),
      reason: oneOf(CONNECT_REASONS),
      state: connectionState,
    },
    { exchange },
  ),
});
export type Message = Infer<typeof message>;

export const TURN_TRIGGERS = ["user", "worker", "bot", "routine", "retry", "connect", "wake"] as const;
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

export const queuedItem = object({
  turn: id,
  message: id,
  text,
  attachments: array(attachment, { max: 20 }),
  createdAt: timestamp,
  editedAt: nullable(timestamp),
  position: count,
});
export type QueuedItem = Infer<typeof queuedItem>;

const approvalFields = {
  id,
  bot: id,
  conversation: nullable(id),
  tool: label,
  summary: text,
  detail: text,
  createdAt: timestamp,
  expiresAt: timestamp,
  state: oneOf(["pending", "allowed", "denied", "expired"]),
  decidedBy: nullable(id),
  decidedAt: nullable(timestamp),
};

const previewText = string({ max: 4000 });

const draftAddress = string({
  min: 3,
  max: 65,
  pattern: /^[a-z0-9-]{1,32}\/[a-z0-9-]{1,32}$/,
  message: "must be a connector address",
});

export const draftPreview = tagged("form", {
  mapped: object({
    address: draftAddress,
    to: nullable(previewText),
    subject: nullable(previewText),
    body: nullable(previewText),
    attachments: array(previewText, { max: 20 }),
  }),
  table: object({
    address: draftAddress,
    rows: array(object({ name: string({ min: 1, max: 128 }), value: previewText }), { max: 64 }),
  }),
});
export type DraftPreview = Infer<typeof draftPreview>;

export const approval = tagged("kind", {
  ask: object(approvalFields),
  draft: object({ ...approvalFields, preview: draftPreview }),
  run: object({ ...approvalFields, command: runCommandText, binding: runBindingText }),
});
export type Approval = Infer<typeof approval>;

export const HTTP_PROVIDERS = ["anthropic", "openai", "google", "xai", "openrouter", "openai-compatible"] as const;
export const AGENT_ENGINES = ["claude", "codex"] as const;
export const SIGN_IN_ENGINES = ["claude", "codex", "copilot", "auggie", "kiro", "grok", "antigravity", "cursor"] as const;
export const SIGN_IN_PHASES = ["preparing", "downloading", "waiting-for-code", "waiting-for-browser", "verifying", "done", "failed"] as const;
export type SignInPhase = (typeof SIGN_IN_PHASES)[number];
export const API_KEY_STATUSES = ["ok", "needs-sign-in", "unusable", "unknown"] as const;
export const CHATGPT_STATUSES = ["signed-out", "signed-in", "needs-sign-in", "plan-sharing-not-granted", "usage-limit-reached"] as const;
export const SUBSCRIPTION_STATUSES = ["signed-out", "signed-in", "needs-sign-in"] as const;
export const ACCOUNT_STATUSES = [
  "ok",
  "needs-sign-in",
  "unusable",
  "unknown",
  "signed-out",
  "signed-in",
  "plan-sharing-not-granted",
  "usage-limit-reached",
] as const;

const accountCommon = {
  id,
  label,
  skipUntil: nullable(timestamp),
  error: nullable(text),
};

export const MAX_USAGE_WINDOWS = 8;

/** One allowance window of a plan, as the vendor reported it (spec 0034). */
export const usageWindow = object({
  id: slug,
  label,
  usedPercent: number({ min: 0, max: 100 }),
  resetsAt: nullable(timestamp),
});
export type UsageWindow = Infer<typeof usageWindow>;

export const accountUsage = object({
  windows: array(usageWindow, { min: 1, max: MAX_USAGE_WINDOWS }),
  updatedAt: timestamp,
});
export type AccountUsage = Infer<typeof accountUsage>;

/** Absent or null means the usage is not known. Optional for older senders. */
const accountOptional = { usage: nullable(accountUsage) };

/** An account as clients see it: never the secret. */
export const account = tagged("kind", {
  "api-key": object(
    { ...accountCommon, status: oneOf(API_KEY_STATUSES), provider: oneOf(HTTP_PROVIDERS), baseUrl: nullable(url) },
    accountOptional,
  ),
  subscription: object({ ...accountCommon, status: oneOf(SUBSCRIPTION_STATUSES), engine: oneOf(AGENT_ENGINES) }, accountOptional),
  chatgpt: object({ ...accountCommon, status: oneOf(CHATGPT_STATUSES), clientId: string({ min: 1, max: 256 }) }, accountOptional),
});
export type Account = Infer<typeof account>;

export const modelInfo = object(
  {
    id: modelId,
    label: nullable(label),
    efforts: array(effort, { max: 16 }),
    contextWindow: nullable(integer({ min: 1 })),
    images: boolean,
  },
  {
    name: label,
    status: oneOf(["current", "legacy"]),
    isNew: boolean,
  },
);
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

export const settings = object(
  {
    permission: permissionMode,
    effort: nullable(effort),
    device: nullable(id),
    folder: nullable(filePath),
  },
  { tasks: taskModels },
);
export type Settings = Infer<typeof settings>;

export const DEVICE_KINDS = ["primary", "joined", "ssh", "client"] as const;

const sshHost = string({ min: 1, max: 1024 });

const deviceFields = {
  id,
  name: label,
  pairedAt: nullable(timestamp),
  lastSeenAt: nullable(timestamp),
  revoked: boolean,
};

export const DEVICE_STATES = ["online", "offline"] as const;

export const deviceReport = object({
  cores: integer({ min: 1, max: 65_536 }),
  load: number({ min: 0, max: 1_000_000 }),
  totalMemory: count,
  freeMemory: count,
  workers: count,
});

export const deviceCapacity = object({ ...deviceReport.required, reportedAt: timestamp });
export type DeviceCapacity = Infer<typeof deviceCapacity>;

const deviceStatus = { state: oneOf(DEVICE_STATES), capacity: deviceCapacity };

export const device = tagged("kind", {
  primary: object(deviceFields, deviceStatus),
  joined: object(deviceFields, deviceStatus),
  client: object(deviceFields, deviceStatus),
  ssh: object({ ...deviceFields, sshAlias: sshHost }, deviceStatus),
});
export type Device = Infer<typeof device>;
export type DeviceState = (typeof DEVICE_STATES)[number];

export const pin = object({
  scope: oneOf(["workspace", "bot"]),
  target: string({ min: 1, max: 4096 }),
  device: id,
});
export type Pin = Infer<typeof pin>;

export const agent = object(
  {
    device: id,
    name: slug,
    version: string({ min: 1, max: 80 }),
    signedIn: nullable(boolean),
    connected: boolean,
    checkedAt: timestamp,
  },
  { identity: string({ min: 3, max: 200 }) },
);
export type Agent = Infer<typeof agent>;

export const RUN_STATES = ["running", "succeeded", "failed", "stopped", "interrupted"] as const;
export const RUN_ENGINES = ["claude-code", "cursor"] as const;

export const run = object({
  id,
  device: id,
  name: label,
  state: oneOf(RUN_STATES),
  engine: nullable(oneOf(RUN_ENGINES)),
  startedAt: timestamp,
  endedAt: nullable(timestamp),
  live: boolean,
});
export type Run = Infer<typeof run>;

export const botFile = object({ path: filePath, size: count, modifiedAt: timestamp });
export type BotFile = Infer<typeof botFile>;

export const botTemplate = object({
  id: slug,
  name: label,
  role: label,
  description: label,
  instructions: text,
  starter: label,
});
export type BotTemplate = Infer<typeof botTemplate>;

export const NOTICE_KINDS = ["reply", "failed", "worker", "input", "approval", "backup"] as const;

/** A time of day for `backup.schedule`, `HH:MM` in 24-hour local time. */
export const backupClock = string({
  pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
  message: "must be a time of day HH:MM",
});

export const backupSchedule = object({
  folder: filePath,
  at: backupClock,
  keep: integer({ min: 1, max: 1000 }),
  sameDisk: boolean,
});
export type BackupSchedule = Infer<typeof backupSchedule>;

/** One `backups` row. `documentSeq` is the highest `document_updates.seq` in that copy. */
export const backupRun = object({
  id,
  started: timestamp,
  finished: nullable(timestamp),
  file: filePath,
  size: nullable(count),
  documentSeq: nullable(seq),
  error: nullable(text),
});
export type BackupRun = Infer<typeof backupRun>;

export const CONNECTOR_AUTHS = ["oauth", "key", "none", "local"] as const;
export const connectorAuth = oneOf(CONNECTOR_AUTHS);
export type ConnectorAuth = Infer<typeof connectorAuth>;

export const TOOL_EFFECTS = ["read", "write", "send", "irreversible"] as const;
export const toolEffect = oneOf(TOOL_EFFECTS);
export type ToolEffect = Infer<typeof toolEffect>;

export const PLUGIN_SOURCES = ["catalog", "folder"] as const;
export const pluginSource = oneOf(PLUGIN_SOURCES);
export type PluginSource = Infer<typeof pluginSource>;

const toolName = string({
  min: 1,
  max: 128,
  pattern: /^[A-Za-z0-9_-]+$/,
  message: "must be letters, digits, _ and -",
});

const headerOrEnvName = string({
  min: 1,
  max: 128,
  pattern: /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/,
  message: "must be a header or environment name",
});

export const keyField = object({
  id: slug,
  label,
  where: oneOf(["header", "env"]),
  name: headerOrEnvName,
  secret: boolean,
});
export type KeyField = Infer<typeof keyField>;

export const toolRule = object(
  { name: toolName, effect: toolEffect },
  {
    hidden: boolean,
    draft: object({ to: toolName, body: toolName }, { subject: toolName, attachments: toolName }),
  },
);
export type ToolRule = Infer<typeof toolRule>;

export const connectorTarget = tagged("transport", {
  http: object({ url }),
  stdio: object({
    command: string({ min: 1, max: 1024 }),
    args: array(string({ min: 0, max: 1024 }), { max: 64 }),
    cwd: nullable(filePath),
  }),
});
export type ConnectorTarget = Infer<typeof connectorTarget>;

export const definitionHash = string({
  min: 64,
  max: 64,
  pattern: /^[0-9a-f]{64}$/,
  message: "must be 64 hex characters",
});

export const CONNECTION_TOOL_TITLE_MAX = 200;
export const CONNECTION_TOOL_DESCRIPTION_MAX = 8000;
/** Four times other JSON fields: real servers send schemas of tens of kilobytes, and Korean text is 3 bytes a character. */
export const CONNECTION_TOOL_SCHEMA_BYTES = 131_072;

export const connectionTool = object(
  {
    name: toolName,
    title: string({ max: CONNECTION_TOOL_TITLE_MAX }),
    description: string({ max: CONNECTION_TOOL_DESCRIPTION_MAX }),
    inputSchema: jsonValueOf(CONNECTION_TOOL_SCHEMA_BYTES),
    effect: toolEffect,
    definitionHash,
  },
  { readOnlyHint: boolean, destructiveHint: boolean },
);
export type ConnectionTool = Infer<typeof connectionTool>;

export const settingValue = object({
  field: slug,
  value: string({ max: 4096 }),
});
export type SettingValue = Infer<typeof settingValue>;

export const settingValues = array(settingValue, { max: 32 });

/** Cloudflare's authorization server alone offers 405 scopes, and a token can grant all of them. */
export const OAUTH_SCOPES_MAX = 1024;
export const OAUTH_SCOPE_CHARS_MAX = 256;
const grantedScopes = array(string({ min: 1, max: OAUTH_SCOPE_CHARS_MAX }), { max: OAUTH_SCOPES_MAX });

/** Lowercase mailbox the service reports for one sign-in. Not a secret. */
const accountEmail = string({
  min: 3,
  max: 320,
  pattern:
    /^[a-z0-9](?:[a-z0-9._+-]*[a-z0-9])?@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/,
  message: "must be an email address",
});

export const oauthCredential = object(
  {
    issuer: url,
    tokenEndpoint: url,
    clientId: string({ min: 1, max: 512 }),
    accessToken: string({ min: 1, max: 16_384 }),
    refreshToken: string({ min: 1, max: 16_384 }),
    expiresAt: timestamp,
    scopes: grantedScopes,
    resource: url,
  },
  { clientSecret: string({ min: 1, max: 16_384 }), account: nullable(accountEmail) },
);
export type OAuthCredential = Infer<typeof oauthCredential>;

const boundedText = (max: number) => string({ max });

export const connection = object(
  {
    id,
    connector: slug,
    label: slug,
    state: connectionState,
    detail: nullable(boundedText(2000)),
    issuer: nullable(string({ max: 2048 })),
    clientId: nullable(string({ max: 512 })),
    scopes: grantedScopes,
    settings: settingValues,
    notes: boundedText(8000),
    tools: array(connectionTool, { max: 200 }),
    toolsFetchedAt: nullable(timestamp),
    lastError: nullable(boundedText(2000)),
    createdAt: timestamp,
  },
  { account: nullable(accountEmail) },
);
export type Connection = Infer<typeof connection>;

export const connector = object({
  id: slug,
  title: label,
  plugin: nullable(id),
  target: connectorTarget,
  auth: connectorAuth,
  keyFields: array(keyField, { max: 16 }),
  guidelines: boundedText(8000),
  toolRules: array(toolRule, { max: 200 }),
  trustReadOnly: boolean,
  defaultConnection: nullable(id),
  enabled: boolean,
  connections: array(connection),
});
export type Connector = Infer<typeof connector>;

const skillName = string({
  min: 1,
  max: 64,
  pattern: /^[a-z0-9-]+$/,
  message: "must be a skill name",
});

export const pluginRecord = object({
  id: slug,
  version: string({ min: 1, max: 64 }),
  title: label,
  source: pluginSource,
  hash: definitionHash,
  installedAt: timestamp,
  skills: array(skillName, { max: 64 }),
});
export type PluginRecord = Infer<typeof pluginRecord>;

const SKIPPED_KINDS = ["hooks", "commands", "agents", "language-servers"] as const;

export const pluginSkipped = object({
  kind: oneOf(SKIPPED_KINDS),
  path: string({ min: 1, max: 256 }),
});
export type PluginSkipped = Infer<typeof pluginSkipped>;

export const PLUGIN_CATEGORIES = [
  "productivity",
  "communication",
  "design-media",
  "developer",
  "more",
  "this-mac",
] as const;
export const pluginCategory = oneOf(PLUGIN_CATEGORIES);
export type PluginCategory = Infer<typeof pluginCategory>;

const catalogKeyField = object({
  id: slug,
  label,
  secret: boolean,
});

export const catalogPlugin = object({
  id: slug,
  title: label,
  summary: string({ min: 1, max: 500 }),
  version: string({ min: 1, max: 64 }),
  installed: boolean,
  icon: string({ min: 1, max: 64 }),
  category: pluginCategory,
  developer: string({ max: 200 }),
  website: string({ max: 2048 }),
  description: string({ max: 8000 }),
  recommended: boolean,
  skills: array(
    object({
      name: skillName,
      description: string({ max: 1000 }),
    }),
    { max: 64 },
  ),
  connectors: array(
    object({
      id: slug,
      title: label,
      auth: connectorAuth,
      keyFields: array(catalogKeyField, { max: 16 }),
    }),
    { max: 32 },
  ),
});
export type CatalogPlugin = Infer<typeof catalogPlugin>;

const clockTime = object({
  hour: integer({ min: 0, max: 23 }),
  minute: integer({ min: 0, max: 59 }),
});

function uniqueValues<T>(
  items: Schema<readonly T[]>,
  key: (value: T) => number,
  message: string,
): Schema<readonly T[]> {
  return {
    check: (value, path, issues) => {
      if (!items.check(value, path, issues)) return false;
      const seen = new Set<number>();
      for (const entry of value as readonly T[]) {
        const stamp = key(entry);
        if (seen.has(stamp)) {
          issues.push({ path, message });
          return false;
        }
        seen.add(stamp);
      }
      return true;
    },
  };
}

const weekdays = uniqueValues(
  array(integer({ min: 0, max: 6 }), { min: 1, max: 7 }),
  (day) => day,
  "must list each day once",
);

const clockTimes = uniqueValues(
  array(clockTime, { min: 1, max: 24 }),
  (time) => time.hour * 60 + time.minute,
  "must list each time once",
);

const timeZoneName = string({ min: 1, max: 64 });

const timeZone: Schema<string> = {
  check: (value, path, issues) => {
    if (!timeZoneName.check(value, path, issues)) return false;
    try {
      Intl.DateTimeFormat("en-US", { timeZone: value as string });
      return true;
    } catch {
      issues.push({ path, message: "must be an IANA time zone" });
      return false;
    }
  },
};

export const schedule = tagged("kind", {
  weekly: object({ days: weekdays, times: clockTimes, tz: timeZone }),
  every: object({ minutes: integer({ min: 1, max: 10080 }) }),
  once: object({ at: timestamp }),
});
export type Schedule = Infer<typeof schedule>;

export const routine = object(
  {
    id,
    bot: id,
    name: label,
    prompt: text,
    schedule,
    enabled: boolean,
    lastRunAt: nullable(timestamp),
    nextRunAt: nullable(timestamp),
  },
  {
    lastRun: object({ at: timestamp, result: oneOf(["ok", "failed", "quiet"]) }),
    tier: nullable(taskTierName),
  },
);
export type Routine = Infer<typeof routine>;

export const routineRun = object({
  id,
  routine: id,
  status: oneOf(["running", "done", "error", "quiet", "skipped"]),
  card: nullable(id),
  startedAt: timestamp,
  endedAt: nullable(timestamp),
});
export type RoutineRun = Infer<typeof routineRun>;

export const HOOK_KINDS = ["generic", "github", "slack"] as const;

export const hookEvent = string({
  min: 1,
  max: 100,
  pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
  message: "must be an event name: letters, digits, and . _ : -",
});

export const hookEvents = array(hookEvent, { max: 32 });

/** A signing secret the sending service issued. It is a param only and is never returned. */
export const hookSecret = string({
  min: 16,
  max: 256,
  pattern: /^[\x21-\x7e]+$/,
  message: "must be 16 to 256 printable characters with no spaces",
});

export const hook = object(
  {
    id,
    bot: id,
    name: label,
    kind: oneOf(HOOK_KINDS),
    enabled: boolean,
    events: hookEvents,
    prompt: text,
    createdAt: timestamp,
    lastDeliveryAt: nullable(timestamp),
    deliveries: count,
    dropped: count,
  },
  { lastRun: object({ at: timestamp, result: oneOf(["ok", "failed", "quiet"]) }) },
);
export type Hook = Infer<typeof hook>;

export const WAKE_KINDS = ["follow-up", "check-in", "greeting"] as const;
export const WAKE_STATES = ["waiting", "fired", "cancelled"] as const;
export const wakeNote = string({ min: 1, max: 1000 });

/** A turn the bot starts by itself: a follow-up, a check-in, or a greeting (spec 0037). */
export const wake = object({
  id,
  bot: id,
  conversation: id,
  kind: oneOf(WAKE_KINDS),
  dueAt: timestamp,
  note: nullable(wakeNote),
  state: oneOf(WAKE_STATES),
  turn: nullable(id),
  createdAt: timestamp,
});
export type Wake = Infer<typeof wake>;

export const WORKER_KINDS = ["terminal", "local-agent", "cloud-agent", "ci", "pr", "other"] as const;
export const WORKER_STATUSES = [
  "queued",
  "running",
  "waiting",
  "blocked",
  "done",
  "failed",
  "cancelled",
  "stale",
  "needs-input",
] as const;
export const WORKER_CAPABILITIES = ["steer", "stop", "rerun", "terminal", "transcript"] as const;
export const WORKER_FINISH_STATUSES = ["done", "failed", "cancelled"] as const;

export const workerEngine = string({
  min: 1,
  max: 32,
  pattern: /^[a-z0-9][a-z0-9._-]*$/,
  message: "must be an engine name",
});

export const workerPrompt = string({ min: 1, max: 8000 });

const workerProgress = string({ max: 2000 });
const workerActivity = string({ max: 500 });
const workerPlacement = string({ max: 2000 });
const workerTmux = string({ min: 1, max: 256 });

export const workerLinks = object({}, { url, prUrl: url, logPath: filePath });
export type WorkerLinks = Infer<typeof workerLinks>;

export const workerRequest = tagged("kind", {
  steer: object({ text: workerPrompt }),
  stop: object({}),
  rerun: object({}),
});
export type WorkerRequest = Infer<typeof workerRequest>;

export const ADAPTER_NAMES = ["cursor-cloud", "github"] as const;
export const adapterName = oneOf(ADAPTER_NAMES);
export type AdapterName = Infer<typeof adapterName>;

const adapterRepo = string({
  min: 3,
  max: 200,
  pattern: /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/,
  message: "must be owner/name",
});
const adapterNumber = string({ min: 1, max: 64, pattern: /^[0-9]+$/, message: "must be a number" });
const adapterEvery = integer({ min: 1, max: 3600 });

/** How the daemon watches a cloud or CI Worker. `github` needs `runId` or `pr`, not both. */
export const workerAdapter = tagged("name", {
  "cursor-cloud": object({ agentId: string({ min: 1, max: 200 }) }, { everySeconds: adapterEvery }),
  github: object({ repo: adapterRepo }, { runId: adapterNumber, pr: adapterNumber, everySeconds: adapterEvery }),
});
export type WorkerAdapter = Infer<typeof workerAdapter>;

export const workerModel = string({
  min: 1,
  max: 200,
  pattern: /^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/,
  message: "must be a model id of letters, digits, and . _ : / @ -",
});

export const worker = object(
  {
  id,
  bot: id,
  conversation: id,
  turn: nullable(id),
  kind: oneOf(WORKER_KINDS),
  engine: nullable(workerEngine),
  prompt: workerPrompt,
  status: oneOf(WORKER_STATUSES),
  title: label,
  progress: nullable(workerProgress),
  activity: nullable(workerActivity),
  stopRequested: boolean,
  seen: boolean,
  device: nullable(id),
  folder: nullable(filePath),
  placement: nullable(workerPlacement),
  tmux: nullable(workerTmux),
  transcript: nullable(id),
  capabilities: array(oneOf(WORKER_CAPABILITIES), { max: 5 }),
  links: nullable(workerLinks),
  startedAt: timestamp,
  updatedAt: timestamp,
  },
  { model: workerModel },
);
export type Worker = Infer<typeof worker>;

export const MAX_PINNED_BOTS = 200;
export const MAX_BOT_GROUPS = 100;
export const MAX_APPEARANCE_OVERRIDES = 500;
export const MAX_DISPLAY_NAME = 48;

export const pinnedBots = array(id, { max: MAX_PINNED_BOTS });

export const botGroup = object({
  id,
  name: label,
  coordinatorId: id,
  memberIds: array(id, { min: 2, max: 6 }),
  sessionKey: string({ min: 1, max: 300 }),
  createdAt: count,
  updatedAt: count,
});
export type BotGroup = Infer<typeof botGroup>;
export const botGroups = array(botGroup, { max: MAX_BOT_GROUPS });

export const avatarId = string({
  min: 1,
  max: 64,
  pattern: /^[a-z0-9][a-z0-9-]*$/,
  message: "must be an avatar id: lowercase letters, digits, and -",
});

export const appearanceFields = {
  avatarId,
  colorSlot: integer({ min: 1, max: 64 }),
  displayName: string({ min: 1, max: MAX_DISPLAY_NAME }),
};

export const botAppearance = object({ bot: id }, appearanceFields);
export type BotAppearance = Infer<typeof botAppearance>;

export const clientPrefs = object({
  pins: pinnedBots,
  groups: botGroups,
  appearance: array(botAppearance, { max: MAX_APPEARANCE_OVERRIDES }),
});
export type ClientPrefs = Infer<typeof clientPrefs>;

/** Skill improvement loop (spec 0036). */
export const SKILL_ORIGINS = ["shipped", "user", "auto"] as const;
export const SKILL_EVIDENCE_KINDS = ["skill-load", "tool-failed", "tool-denied", "correction"] as const;
export const SKILL_PROPOSAL_ACTIONS = ["create", "update", "retire"] as const;
export const SKILL_PROPOSAL_STATUSES = ["rejected", "waiting", "verified", "applied", "declined", "stale"] as const;
export const SKILL_RUN_STATUSES = ["running", "done", "abstained", "error"] as const;

export const skillInfo = object(
  { name: slug, description: text },
  {
    origin: oneOf(SKILL_ORIGINS),
    version: nullable(integer({ min: 1 })),
    proposal: nullable(id),
    changedAt: nullable(timestamp),
  },
);
export type SkillInfo = Infer<typeof skillInfo>;

export const skillEvidence = object({
  id,
  turn: id,
  conversation: id,
  bot: id,
  message: nullable(id),
  kind: oneOf(SKILL_EVIDENCE_KINDS),
  skill: nullable(slug),
  tool: nullable(label),
  detail: text,
  createdAt: timestamp,
});
export type SkillEvidence = Infer<typeof skillEvidence>;

export const skillCheck = object({ name: slug, ok: boolean, message: text });
export type SkillCheck = Infer<typeof skillCheck>;

/** `skill` and `retire` keep the name the model gave, so the format check can reject a bad one. */
export const skillProposal = object({
  id,
  run: id,
  action: oneOf(SKILL_PROPOSAL_ACTIONS),
  skill: label,
  content: nullable(text),
  retire: nullable(label),
  retireReason: nullable(text),
  evidence: array(label, { max: 50 }),
  occurrences: count,
  reasoning: text,
  checks: array(skillCheck, { max: 32 }),
  judge: nullable(object({ verdict: oneOf(["cleared", "not-cleared"] as const), reason: text })),
  status: oneOf(SKILL_PROPOSAL_STATUSES),
  createdAt: timestamp,
  decidedBy: nullable(label),
  decidedAt: nullable(timestamp),
});
export type SkillProposal = Infer<typeof skillProposal>;

export const skillRun = object({
  id,
  bot: nullable(id),
  trigger: oneOf(["schedule", "manual"] as const),
  status: oneOf(SKILL_RUN_STATUSES),
  note: nullable(text),
  proposals: array(skillProposal, { max: 16 }),
  startedAt: timestamp,
  endedAt: nullable(timestamp),
});
export type SkillRun = Infer<typeof skillRun>;

export const skillLoop = object({
  enabled: boolean,
  judge: integer({ min: 0, max: 100 }),
  bot: nullable(id),
  lastRunAt: nullable(timestamp),
  nextRunAt: nullable(timestamp),
});
export type SkillLoop = Infer<typeof skillLoop>;

/** How a process dials the main device (spec 0038, The reach record). */
export const reach = tagged("kind", {
  address: object({
    url: string({ min: 1, max: 2048, pattern: /^wss?:\/\/\S+$/, message: "must be a ws or wss URL" }),
  }),
  ssh: object({ host: sshHost, port: integer({ min: 1, max: 65_535 }) }),
});
export type Reach = Infer<typeof reach>;

export const MOVE_PHASES = ["locked", "carried", "handed-over", "cancelled", "reverted"] as const;
export type MovePhase = (typeof MOVE_PHASES)[number];

/** A move of the main device as `primary.status` and the `move` event show it (spec 0038, The move). */
export const move = object({
  id,
  target: object({ device: id, name: label }),
  reach,
  phase: oneOf(MOVE_PHASES),
  startedAt: timestamp,
  handedOverAt: nullable(timestamp),
  keepUntil: nullable(timestamp),
  reason: nullable(text),
});
export type Move = Infer<typeof move>;

/** One reason a move cannot start now, and which machine or link it is about. */
export const moveBlocker = object({ on: oneOf(["source", "target", "reach"] as const), text });
export type MoveBlocker = Infer<typeof moveBlocker>;

const agentSide = nullable(object({ version: string({ min: 1, max: 80 }), signedIn: nullable(boolean) }));

/** One agent CLI on the source and on the target. `signInAfter` marks a sign-in that will not carry over. */
export const moveSignIn = object({ name: slug, source: agentSide, target: agentSide, signInAfter: boolean });
export type MoveSignIn = Infer<typeof moveSignIn>;

/** A Yjs update or state vector, base64url without padding. Empty is a fresh document. */
export const yjsUpdate = string({
  min: 0,
  max: 2_000_000,
  pattern: /^[A-Za-z0-9_-]*$/,
  message: "must be base64url without padding",
});

export const DOCUMENT_KINDS = ["page", "collection"] as const;

/**
 * The list row of a document (spec 0040 §3.1). The body stays in the Yjs document
 * and is read with `document.sync`, so a stored event stays small.
 */
export const documentRecord = object(
  {
    id,
    kind: oneOf(DOCUMENT_KINDS),
    parent: nullable(id),
    position: string({ min: 1, max: 1024 }),
    title: string({ max: 100_000 }),
    props: jsonValue,
    schema: nullable(jsonValue),
    views: nullable(jsonValue),
    updateSeq: seq,
    updated: timestamp,
    trashedAt: nullable(timestamp),
  },
  {
    /**
     * The conversation and NFC file name of a document a bot sent (spec 0040 §2.2).
     * Null for a document the person created. Optional so an older row still
     * parses. Maru Server always sends both. An older app rejects a row that
     * includes them until it is updated; the app ships before that server.
     */
    conversation: nullable(id),
    name: nullable(label),
  },
);
export type DocumentRecord = Infer<typeof documentRecord>;

export const FILTER_OPERATORS = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "is_empty", "is_not_empty"] as const;

export const collectionFilter = object(
  { property: string({ min: 1, max: 128 }), operator: oneOf(FILTER_OPERATORS) },
  { value: jsonValue },
);

export const collectionSort = object({
  property: string({ min: 1, max: 128 }),
  direction: oneOf(["asc", "desc"] as const),
});

export const collectionRow = object({
  id,
  title: string({ max: 100_000 }),
  position: string({ min: 1, max: 1024 }),
  props: jsonValue,
  created: timestamp,
  updated: timestamp,
});

export const collectionGroup = object({
  id: nullable(string({ min: 1, max: 200 })),
  name: string({ max: 1_000 }),
  rows: array(id, { max: 10_000 }),
});

/** The agent CLIs whose plan usage `usage.list` reads (spec 0027, Usage). */
export const USAGE_AGENTS = ["claude", "codex", "cursor", "grok", "antigravity"] as const;
export type UsageAgentName = (typeof USAGE_AGENTS)[number];
export const MAX_USAGE_LIMITS = 16;

/** One limit as the agent CLI reported it. `window` is its length in minutes, when known. */
export const usageLimit = object({
  name: label,
  usedPercent: number({ min: 0, max: 100 }),
  resetsAt: nullable(timestamp),
  window: nullable(integer({ min: 1, max: 525_600 })),
});
export type UsageLimit = Infer<typeof usageLimit>;

/** At most this many rows in one `usage.list`: one per agent and per device or account. */
export const MAX_USAGE_ROWS = 80;

/** What one agent CLI said on one device. `unknown` is set when it gave no figure. */
export const usageReading = object({
  plan: nullable(label),
  limits: array(usageLimit, { max: MAX_USAGE_LIMITS }),
  unknown: nullable(label),
});
export type UsageReading = Infer<typeof usageReading>;

/**
 * One seat of an agent: a device, or several devices signed in to the same account.
 * An agent with no limits it could report is `unknown`: Maru never guesses a figure.
 * `devices` lists every device of a merged seat, `account` is the sign-in the CLI reported,
 * and `offline` marks a joined device that did not answer (its last reading, or none).
 */
export const usageAgent = object(
  {
    agent: oneOf(USAGE_AGENTS),
    device: label,
    plan: nullable(label),
    limits: array(usageLimit, { max: MAX_USAGE_LIMITS }),
    /** Why the limits are missing, in a short phrase. Null when the agent reported them. */
    unknown: nullable(label),
    checkedAt: timestamp,
  },
  {
    devices: array(label, { min: 1, max: 32 }),
    account: string({ min: 3, max: 200 }),
    offline: boolean,
  },
);
export type UsageAgent = Infer<typeof usageAgent>;
