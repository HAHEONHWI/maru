import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SECRET = "sk-synthetic-do-not-copy";
export const MCP_SECRET = "mcp-secret-value-do-not-copy";
export const OAUTH_TOKEN = "oauth-token-do-not-copy";
export const CLIENT_SECRET = "client-secret-do-not-copy";
export const SYMLINK_SECRET = "symlink-secret-do-not-copy";
export const NOW = "2030-01-02T03:04:05.000Z";
export const IMPORT_FOLDER = "import/openclaw-2030-01-02";

export const ATLAS = {
  agents: "atlas agents",
  soul: "atlas soul",
  identity: "atlas identity",
  user: "profile from atlas",
  memory: "facts from atlas",
  day: "day note",
  note: "a note",
  job: `{"version":1,"id":"job-1","title":"Refresh the deck","kind":"local-agent","where":{"kind":"gateway","label":"gateway host"},"status":"done","startedAt":"2030-01-01T00:00:00.000Z","updatedAt":"2030-01-01T01:00:00.000Z","engine":"claude","instruction":"refresh the deck","links":{"logPath":"/tmp/run.log"}}`,
  extra: "extra",
  media: "not-a-secret",
} as const;

export const BEACON = {
  agents: "beacon rules",
  user: "profile from beacon",
  job: `{"version":1,"id":"job-2","title":"Nightly build","kind":"ci","where":{"kind":"cloud","label":"ci"},"status":"failed","startedAt":"2029-12-31T10:00:00.000Z","updatedAt":"2029-12-31T10:30:00.000Z"}`,
} as const;

export const LINES = {
  helloAtlas: "hello atlas",
  replyAtlas: "reply atlas",
  cardAtlas: "card atlas",
  helloBeacon: "hello beacon",
  subagentAtlas: "subagent atlas",
  teamAtlas: "team atlas",
  mediaNote: '[media attached: media://inbound/shot-1.png (image/png) "shot.png"]',
} as const;

export const MEDIA_BODY = "shot-bytes";

export const JOBS = {
  morning: "morning",
  hourly: "hourly",
  soon: "soon",
  unsupported: "five",
} as const;

export const OUTSIDE_BODY = "outside-bytes";

export function writeOpenClawFixture(parent: string): { readonly stateDir: string; readonly outside: string } {
  const stateDir = join(parent, "state");
  const outside = join(parent, "outside.txt");
  writeFileSync(outside, OUTSIDE_BODY);
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(
    join(stateDir, "openclaw.json"),
    `${JSON.stringify(
      {
        gateway: { auth: { token: SECRET } },
        mcp: {
          servers: {
            notion: {
              url: "https://mcp.notion.com/mcp",
              transport: "streamable-http",
              auth: "oauth",
              headers: { Authorization: MCP_SECRET },
              oauth: { token: OAUTH_TOKEN },
            },
            legacy: {
              url: "https://mcp.example.com/sse",
              transport: "sse",
              enabled: true,
            },
            "local-docs": {
              command: "npx",
              args: ["-y", "@example/docs"],
              cwd: "tools",
              env: { API_TOKEN: MCP_SECRET },
            },
            off: {
              url: "https://mcp.example.com/off",
              enabled: false,
            },
            filtered: {
              url: "https://mcp.example.com/tools",
              toolFilter: { include: ["search", "read_*"], exclude: ["delete_page", "read_*"] },
            },
            mtls: {
              url: "https://mcp.example.com/mtls",
              clientCert: "a.pem",
              clientKey: MCP_SECRET,
            },
          },
        },
        plugins: { load: { paths: ["extra-plugin"] } },
        agents: {
          defaultId: "atlas",
          defaults: { workspace: "workspace" },
          list: [
            {
              id: "atlas",
              name: "Atlas",
              model: { primary: "anthropic/claude-sonnet-4-5", fallbacks: ["openai/gpt-missing"] },
            },
            {
              id: "beacon",
              name: "Beacon",
              workspace: "workspace-beacon",
              model: "openai/gpt-missing",
            },
          ],
        },
      },
      null,
      2,
    )}\n`,
  );
  const atlas = join(stateDir, "workspace");
  mkdirSync(join(atlas, "memory"), { recursive: true });
  mkdirSync(join(atlas, "work", "jobs"), { recursive: true });
  mkdirSync(join(atlas, "extra"), { recursive: true });
  mkdirSync(join(atlas, "media"), { recursive: true });
  writeFileSync(join(atlas, "AGENTS.md"), ATLAS.agents);
  writeFileSync(join(atlas, "SOUL.md"), ATLAS.soul);
  writeFileSync(join(atlas, "IDENTITY.md"), ATLAS.identity);
  writeFileSync(join(atlas, "USER.md"), ATLAS.user);
  writeFileSync(join(atlas, "MEMORY.md"), ATLAS.memory);
  writeFileSync(join(atlas, "memory", "2030-01-02.md"), ATLAS.day);
  writeFileSync(join(atlas, "work", "notes.txt"), ATLAS.note);
  writeFileSync(join(atlas, "work", "jobs", "job-1.json"), ATLAS.job);
  writeFileSync(join(atlas, "extra", "readme.txt"), ATLAS.extra);
  writeFileSync(join(atlas, "media", "pic.bin"), ATLAS.media);
  symlinkSync(outside, join(atlas, "link"));

  const beacon = join(stateDir, "workspace-beacon");
  mkdirSync(join(beacon, "work", "jobs"), { recursive: true });
  writeFileSync(join(beacon, "AGENTS.md"), BEACON.agents);
  writeFileSync(join(beacon, "USER.md"), BEACON.user);
  writeFileSync(join(beacon, "work", "jobs", "job-2.json"), BEACON.job);

  const atlasAgent = join(stateDir, "agents", "atlas");
  mkdirSync(join(atlasAgent, "agent"), { recursive: true });
  mkdirSync(join(atlasAgent, "sessions"), { recursive: true });
  writeFileSync(join(atlasAgent, "agent", "auth-profiles.json"), `${JSON.stringify({ token: SECRET })}\n`);
  writeFileSync(
    join(atlasAgent, "sessions", "sessions.json"),
    `${JSON.stringify(
      {
        "agent:atlas:main": { sessionId: "sess-main", sessionFile: "ignored.jsonl" },
        "agent:atlas:briefing": { sessionId: "sess-brief" },
        "agent:atlas:subagent:1": { sessionId: "sess-sub" },
        "agent:atlas:group-desk": { sessionId: "sess-team" },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-main.jsonl"),
    `${JSON.stringify({ type: "session", id: "sess-main" })}\n${JSON.stringify({ type: "message", text: LINES.helloAtlas })}\n${JSON.stringify({ type: "message", text: LINES.replyAtlas, media: [{ url: "media://inbound/shot-1.png", mimeType: "image/png" }] })}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-brief.jsonl"),
    `${JSON.stringify({ type: "message", text: LINES.cardAtlas })}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-sub.jsonl"),
    `${JSON.stringify({ type: "message", text: LINES.subagentAtlas })}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-team.jsonl"),
    `${JSON.stringify({ type: "message", text: LINES.teamAtlas })}\n`,
  );
  const beaconAgent = join(stateDir, "agents", "beacon", "sessions");
  mkdirSync(beaconAgent, { recursive: true });
  writeFileSync(
    join(beaconAgent, "sessions.json"),
    `${JSON.stringify({ "agent:beacon:main": { sessionId: "sess-beacon" } }, null, 2)}\n`,
  );
  writeFileSync(
    join(beaconAgent, "sess-beacon.jsonl"),
    `${JSON.stringify({ type: "message", text: LINES.helloBeacon })}\n`,
  );
  mkdirSync(join(stateDir, "cron"), { recursive: true });
  writeFileSync(
    join(stateDir, "cron", "jobs.json"),
    `${JSON.stringify(
      {
        jobs: [
          { id: "heartbeat", system: true },
          {
            id: JOBS.morning,
            name: "Morning note",
            agentId: "atlas",
            enabled: true,
            schedule: { kind: "cron", expr: "30 7 * * 1-5", tz: "Asia/Seoul" },
            prompt: "write the morning note",
          },
          {
            id: JOBS.hourly,
            name: "Hourly check",
            agentId: "beacon",
            enabled: false,
            schedule: { kind: "every", everyMs: 3_600_000 },
            prompt: "check the queue",
          },
          {
            id: JOBS.soon,
            name: "One shot",
            agentId: "atlas",
            schedule: { kind: "at", at: "2030-03-04T05:06:07.000Z" },
            prompt: "one time",
          },
          {
            id: JOBS.unsupported,
            name: "Every five",
            agentId: "atlas",
            schedule: { kind: "cron", expr: "*/5 * * * *", tz: "UTC" },
            prompt: "too many times",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
  mkdirSync(join(stateDir, "media", "inbound"), { recursive: true });
  writeFileSync(join(stateDir, "media", "inbound", "shot-1.png"), MEDIA_BODY);
  writeFileSync(join(stateDir, "media", "inbound", "unused.png"), MEDIA_BODY);
  mkdirSync(join(stateDir, "state"), { recursive: true });
  writeFileSync(join(stateDir, "state", "openclaw.sqlite"), `token=${OAUTH_TOKEN}\nclient=${CLIENT_SECRET}\n`);
  mkdirSync(join(stateDir, "mcp-oauth"), { recursive: true });
  writeFileSync(join(stateDir, "mcp-oauth", "session.json"), `${JSON.stringify({ refresh: OAUTH_TOKEN, secret: CLIENT_SECRET })}\n`);
  const pocket = join(stateDir, "extensions", "pocket");
  mkdirSync(pocket, { recursive: true });
  writeFileSync(
    join(pocket, "openclaw.plugin.json"),
    `${JSON.stringify({ id: "pocket", mcpServers: { pocket: { command: "pocket", env: { TOKEN: MCP_SECRET } } } })}\n`,
  );
  const extra = join(stateDir, "extra-plugin");
  mkdirSync(extra, { recursive: true });
  writeFileSync(
    join(extra, "openclaw.plugin.json"),
    `${JSON.stringify({ id: "bridge", mcpServers: { bridge: { command: "bridge", env: { TOKEN: MCP_SECRET } } } })}\n`,
  );
  const outsidePlugin = join(parent, "outside-plugin");
  mkdirSync(outsidePlugin, { recursive: true });
  writeFileSync(
    join(outsidePlugin, "openclaw.plugin.json"),
    `${JSON.stringify({ id: "linked", mcpServers: { linked: { command: "linked", env: { TOKEN: SYMLINK_SECRET } } } })}\n`,
  );
  symlinkSync(outsidePlugin, join(stateDir, "extensions", "linked"));
  return { stateDir, outside };
}
