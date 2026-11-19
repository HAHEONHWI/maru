import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SECRET = "sk-synthetic-do-not-copy";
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
  job: '{"id":"job-1"}',
  extra: "extra",
  media: "not-a-secret",
} as const;

export const BEACON = {
  agents: "beacon rules",
  user: "profile from beacon",
} as const;

export const LINES = {
  helloAtlas: "hello atlas",
  replyAtlas: "reply atlas",
  cardAtlas: "card atlas",
  helloBeacon: "hello beacon",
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
  mkdirSync(beacon, { recursive: true });
  writeFileSync(join(beacon, "AGENTS.md"), BEACON.agents);
  writeFileSync(join(beacon, "USER.md"), BEACON.user);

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
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-main.jsonl"),
    `${JSON.stringify({ type: "session", id: "sess-main" })}\n${JSON.stringify({ type: "message", text: LINES.helloAtlas })}\n${JSON.stringify({ type: "message", text: LINES.replyAtlas })}\n`,
  );
  writeFileSync(
    join(atlasAgent, "sessions", "sess-brief.jsonl"),
    `${JSON.stringify({ type: "message", text: LINES.cardAtlas })}\n`,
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
    `${JSON.stringify({ jobs: [{ id: "heartbeat", system: true }, { id: "daily-note", system: false }] }, null, 2)}\n`,
  );
  return { stateDir, outside };
}
