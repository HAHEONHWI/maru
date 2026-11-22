import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";

export const STORE_SECRET = "store-secret-do-not-copy";

export const SQLITE_LINES = {
  hello: "hello from sqlite",
  reply: "compressed reply from sqlite",
  team: "team note from sqlite",
} as const;

export const SQLITE_JOBS = {
  morning: "sqlite-morning",
  hourly: "sqlite-hourly",
} as const;

const TEAM_KEY = "agent:atlas:group-desk";
const STARTED = 1_893_456_000_000;

const CONVERSATIONS = `CREATE TABLE IF NOT EXISTS conversations (
  conversation_id TEXT NOT NULL PRIMARY KEY,
  channel TEXT NOT NULL,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('direct', 'group', 'channel')),
  peer_id TEXT NOT NULL,
  delivery_target TEXT NOT NULL,
  parent_conversation_id TEXT,
  thread_id TEXT,
  native_channel_id TEXT,
  native_direct_user_id TEXT,
  label TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT`;

const SESSION_NODES = `CREATE TABLE IF NOT EXISTS session_nodes (
  session_key TEXT NOT NULL PRIMARY KEY,
  current_session_id TEXT NOT NULL,
  entry_json TEXT NOT NULL,
  session_started_at INTEGER,
  has_optional_references INTEGER NOT NULL DEFAULT 0,
  snapshot_revision INTEGER NOT NULL DEFAULT 0,
  legacy_acp_migration_json TEXT,
  entry_valid INTEGER NOT NULL DEFAULT 0 CHECK (entry_valid IN (-1, 0, 1)),
  updated_at INTEGER NOT NULL,
  status TEXT CHECK (status IS NULL OR status IN ('running', 'done', 'failed', 'killed', 'timeout')),
  created_at INTEGER,
  created_via TEXT CHECK (created_via IS NULL OR created_via IN ('operator', 'spawn', 'channel', 'cron', 'talk', 'run', 'plugin', 'internal')),
  created_actor_type TEXT CHECK (created_actor_type IS NULL OR created_actor_type IN ('human', 'agent', 'system')),
  created_actor_id TEXT,
  owner_actor_type TEXT,
  owner_actor_id TEXT,
  owner_assigned_by_type TEXT,
  owner_assigned_by_id TEXT,
  owner_assigned_at INTEGER,
  project_id TEXT,
  parent_session_key TEXT,
  spawned_by TEXT,
  fork_source_session_key TEXT,
  fork_source_session_id TEXT,
  fork_source_entry_id TEXT,
  label TEXT,
  display_name TEXT,
  category TEXT,
  icon TEXT,
  pinned_at INTEGER,
  archived_at INTEGER,
  last_read_at INTEGER,
  last_interaction_at INTEGER,
  last_activity_at INTEGER
) STRICT`;

const SESSION_WINDOWS = `CREATE TABLE IF NOT EXISTS session_windows (
  session_id TEXT NOT NULL PRIMARY KEY,
  session_key TEXT NOT NULL,
  previous_session_id TEXT,
  reason TEXT CHECK (reason IS NULL OR reason IN ('initial', 'reset', 'rollover', 'fork', 'rewind', 'switch', 'recovery', 'compaction')),
  session_scope TEXT NOT NULL DEFAULT 'conversation' CHECK (session_scope IN ('conversation', 'shared-main', 'group', 'channel')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  transcript_updated_at INTEGER DEFAULT NULL,
  row_transcript_json TEXT,
  row_transcript_updated_at INTEGER,
  transcript_observed_at INTEGER DEFAULT NULL,
  session_entry_provenance INTEGER NOT NULL DEFAULT 0 CHECK (session_entry_provenance IN (0, 1)),
  acp_owned INTEGER NOT NULL DEFAULT 0 CHECK (acp_owned IN (0, 1)),
  plugin_owner_id TEXT,
  hook_external_content_source TEXT CHECK (hook_external_content_source IS NULL OR hook_external_content_source IN ('gmail', 'webhook')),
  started_at INTEGER,
  ended_at INTEGER,
  status TEXT CHECK (status IS NULL OR status IN ('running', 'done', 'failed', 'killed', 'timeout')),
  chat_type TEXT CHECK (chat_type IS NULL OR chat_type IN ('direct', 'group', 'channel')),
  channel TEXT,
  account_id TEXT,
  primary_conversation_id TEXT,
  model_provider TEXT,
  model TEXT,
  agent_harness_id TEXT,
  parent_session_key TEXT,
  spawned_by TEXT,
  display_name TEXT,
  FOREIGN KEY (session_key) REFERENCES session_nodes(session_key) ON DELETE CASCADE,
  FOREIGN KEY (primary_conversation_id) REFERENCES conversations(conversation_id) ON DELETE SET NULL
) STRICT`;

const TRANSCRIPT_EVENTS = `CREATE TABLE IF NOT EXISTS transcript_events (
  session_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_json TEXT,
  created_at INTEGER NOT NULL,
  event_zstd BLOB,
  event_utf8_bytes INTEGER CHECK (event_utf8_bytes IS NULL OR event_utf8_bytes >= 0),
  navigation_json TEXT,
  navigation_type TEXT,
  navigation_custom_type TEXT,
  navigation_display INTEGER NOT NULL DEFAULT 0,
  message_role TEXT,
  navigation_last_type TEXT,
  navigation_last_custom_type TEXT,
  navigation_valid INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (session_id, seq),
  FOREIGN KEY (session_id) REFERENCES "session_windows"(session_id) ON DELETE CASCADE,
  CHECK (
    (event_json IS NOT NULL AND event_zstd IS NULL)
    OR (
      event_json IS NULL AND event_zstd IS NOT NULL
      AND event_utf8_bytes IS NOT NULL
      AND event_utf8_bytes BETWEEN 1 AND 4194304
      AND length(event_zstd) BETWEEN 1 AND 4194304
      AND navigation_json IS NOT NULL
    )
  ),
  CHECK (
    navigation_json IS NULL OR CASE WHEN json_valid(navigation_json) THEN coalesce(
      octet_length(navigation_json) <= 16384
      AND json_type(navigation_json, '$.version') = 'integer'
      AND json_extract(navigation_json, '$.version') = 1
      AND json_type(navigation_json, '$.report') = 'object'
      AND json_extract(navigation_json, '$.report.kind') IN ('canonical', 'leaf', 'link', 'ignored')
      AND json_type(navigation_json, '$.navigation') = 'object'
      AND json_type(navigation_json, '$.reset') = 'object'
      AND json_type(navigation_json, '$.model') = 'object'
      AND json_type(navigation_json, '$.modelBytes') = 'integer'
      AND json_extract(navigation_json, '$.modelBytes') BETWEEN 0 AND 4194304
      AND json_type(navigation_json, '$.modelWithoutCheckpointBytes') = 'integer'
      AND json_extract(navigation_json, '$.modelWithoutCheckpointBytes') BETWEEN 0 AND 4194304
      AND json_type(navigation_json, '$.withoutCustomDataBytes') = 'integer'
      AND json_extract(navigation_json, '$.withoutCustomDataBytes') BETWEEN 0 AND 4194304,
      0) ELSE 0 END
  )
) STRICT`;

const SESSION_MEMBERS = `CREATE TABLE IF NOT EXISTS session_members (
  session_key TEXT NOT NULL,
  identity_id TEXT NOT NULL,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (session_key, identity_id),
  FOREIGN KEY (session_key) REFERENCES session_nodes(session_key) ON DELETE CASCADE
) STRICT`;

const CRON_JOBS = `CREATE TABLE IF NOT EXISTS cron_jobs (
  store_key TEXT NOT NULL,
  job_id TEXT NOT NULL,
  declaration_key TEXT,
  owner_agent_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  enabled INTEGER NOT NULL,
  agent_id TEXT,
  payload_kind TEXT NOT NULL,
  job_json TEXT NOT NULL,
  grant_definition_revision TEXT,
  grant_definition_generation INTEGER,
  grant_definition_updated_at INTEGER,
  state_json TEXT NOT NULL DEFAULT '{}',
  runtime_updated_at_ms INTEGER,
  schedule_identity TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (store_key, job_id)
) STRICT`;

const SESSION_STATE_HEADS = `CREATE TABLE IF NOT EXISTS session_state_heads (
  session_key TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  last_sequence INTEGER NOT NULL,
  pruned_max_sequence INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_key, agent_id)
) STRICT`;

const SESSION_GROUPS = `CREATE TABLE IF NOT EXISTS session_groups (
  name TEXT NOT NULL PRIMARY KEY,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  cwd TEXT,
  worktree INTEGER
) STRICT`;

const SECRET_STORE_ENTRIES = `CREATE TABLE IF NOT EXISTS secret_store_entries (
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('team', 'identity')),
  scope_id TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('secret', 'env')),
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
  updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0),
  updated_by TEXT,
  deleted_at_ms INTEGER,
  allowed_hosts TEXT,
  CHECK ((scope_kind = 'team' AND scope_id = '') OR (scope_kind = 'identity' AND length(scope_id) > 0)),
  PRIMARY KEY (scope_kind, scope_id, name)
) STRICT`;

export function writeOpenClawSqliteFixture(parent: string): { readonly stateDir: string } {
  const stateDir = join(parent, "state");
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(
    join(stateDir, "openclaw.json"),
    `${JSON.stringify(
      {
        agents: {
          entries: {
            atlas: {
              name: "Atlas",
              default: true,
              workspace: "/Users/old/.openclaw/workspace-atlas",
              agentDir: "/Users/old/.openclaw/agents/atlas/agent",
              model: "anthropic/claude-sonnet-4-5",
            },
            beacon: {
              name: "Beacon",
              workspace: "/home/old/state/workspace-beacon",
              agentDir: "/srv/elsewhere/agents/beacon/agent",
            },
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  mkdirSync(join(stateDir, "workspace-atlas"), { recursive: true });
  writeFileSync(join(stateDir, "workspace-atlas", "AGENTS.md"), "atlas rules");
  mkdirSync(join(stateDir, "workspace-beacon"), { recursive: true });
  writeFileSync(join(stateDir, "workspace-beacon", "AGENTS.md"), "beacon rules");
  mkdirSync(join(stateDir, "agents", "atlas", "sessions"), { recursive: true });
  mkdirSync(join(stateDir, "agents", "beacon", "agent"), { recursive: true });
  writeAgentDatabase(join(stateDir, "agents", "atlas", "agent"));
  writeStateDatabase(join(stateDir, "state"));
  return { stateDir };
}

function writeAgentDatabase(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "openclaw-agent.sqlite"));
  try {
    for (const ddl of [CONVERSATIONS, SESSION_NODES, SESSION_WINDOWS, TRANSCRIPT_EVENTS, SESSION_MEMBERS]) db.exec(ddl);
    const node = db.prepare(
      "INSERT INTO session_nodes (session_key, current_session_id, entry_json, updated_at, display_name) VALUES (?, ?, '{}', ?, ?)",
    );
    node.run("agent:atlas:main", "sess-main", STARTED, null);
    node.run(TEAM_KEY, "sess-team", STARTED, "Desk crew");
    const window = db.prepare(
      "INSERT INTO session_windows (session_id, session_key, session_scope, chat_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    window.run("sess-main", "agent:atlas:main", "conversation", "direct", STARTED, STARTED + 120_000);
    window.run("sess-team", TEAM_KEY, "group", "group", STARTED, STARTED + 60_000);
    const plain = db.prepare("INSERT INTO transcript_events (session_id, seq, event_json, created_at) VALUES (?, ?, ?, ?)");
    plain.run("sess-main", 1, JSON.stringify({ type: "session", id: "sess-main" }), STARTED);
    plain.run("sess-main", 2, JSON.stringify(message("u1", "user", SQLITE_LINES.hello, STARTED)), STARTED);
    const reply = Buffer.from(JSON.stringify(message("a1", "assistant", SQLITE_LINES.reply, STARTED + 60_000)), "utf8");
    db.prepare(
      `INSERT INTO transcript_events (session_id, seq, event_json, created_at, event_zstd, event_utf8_bytes, navigation_json)
       VALUES (?, ?, NULL, ?, ?, ?, ?)`,
    ).run("sess-main", 3, STARTED + 60_000, zstdCompressSync(reply), reply.length, navigation(reply.length));
    plain.run("sess-team", 1, JSON.stringify(message("t1", "user", SQLITE_LINES.team, STARTED)), STARTED);
    const member = db.prepare("INSERT INTO session_members (session_key, identity_id, added_by, added_at) VALUES (?, ?, 'owner', ?)");
    member.run(TEAM_KEY, "atlas", STARTED);
    member.run(TEAM_KEY, "beacon", STARTED + 1);
  } finally {
    db.close();
  }
}

function writeStateDatabase(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, "openclaw.sqlite"));
  try {
    for (const ddl of [CRON_JOBS, SESSION_STATE_HEADS, SESSION_GROUPS, SECRET_STORE_ENTRIES]) db.exec(ddl);
    const job = db.prepare(
      `INSERT INTO cron_jobs (store_key, job_id, owner_agent_id, name, enabled, agent_id, payload_kind, job_json, sort_order, updated_at)
       VALUES ('default', ?, ?, ?, 1, ?, 'agentTurn', ?, ?, ?)`,
    );
    job.run(
      SQLITE_JOBS.morning,
      "atlas",
      "Morning brief",
      "atlas",
      JSON.stringify({
        id: SQLITE_JOBS.morning,
        name: "Morning brief",
        agentId: "atlas",
        enabled: true,
        schedule: { kind: "cron", expr: "0 8 * * 1-5", tz: "UTC" },
        payload: { kind: "agentTurn", message: "write the morning brief" },
      }),
      0,
      STARTED,
    );
    job.run(
      SQLITE_JOBS.hourly,
      "beacon",
      "Hourly check",
      "beacon",
      JSON.stringify({
        id: SQLITE_JOBS.hourly,
        schedule: { kind: "every", everyMs: 3_600_000 },
        payload: { kind: "agentTurn", message: "check the queue" },
      }),
      1,
      STARTED,
    );
    const head = db.prepare("INSERT INTO session_state_heads (session_key, agent_id, last_sequence, updated_at) VALUES (?, ?, 1, ?)");
    head.run(TEAM_KEY, "atlas", STARTED);
    head.run(TEAM_KEY, "beacon", STARTED);
    db.prepare("INSERT INTO session_groups (name, position, created_at) VALUES ('Desk', 0, ?)").run(STARTED);
    db.prepare(
      `INSERT INTO secret_store_entries (scope_kind, scope_id, name, value, kind, created_at_ms, updated_at_ms)
       VALUES ('team', '', 'OPENAI_API_KEY', ?, 'secret', ?, ?)`,
    ).run(STORE_SECRET, STARTED, STARTED);
  } finally {
    db.close();
  }
}

function message(id: string, role: string, text: string, timestamp: number): Record<string, unknown> {
  return {
    type: "message",
    id,
    timestamp: new Date(timestamp).toISOString(),
    message: { role, content: [{ type: "text", text }], timestamp, __openclaw: { id } },
  };
}

function navigation(bytes: number): string {
  return JSON.stringify({
    version: 1,
    report: { kind: "canonical" },
    navigation: { type: "message" },
    reset: {},
    model: {},
    modelBytes: bytes,
    modelWithoutCheckpointBytes: bytes,
    withoutCustomDataBytes: bytes,
  });
}
