import { describe, expect, it } from "vitest";
import type { UsageLimit, UsageReading } from "@chaeyn/maru-protocol";
import { applyAgentReport, listAgents } from "../agents/agents.js";
import type { SshScript } from "../agents/ssh.js";
import { migrate, openDatabase } from "../db/database.js";
import { readPrimary, registerPrimary } from "../devices/devices.js";
import { listUsage, USAGE_CACHE_MS, type UsageServices } from "./list.js";
import type { UsageDeps } from "./read.js";

const START = Date.parse("2026-03-10T09:00:00.000Z");

const OUTPUTS: Readonly<Record<string, string>> = {
  "/fake/claude -p /usage": "Current session: 46% used · resets 11pm (UTC)\nCurrent week (Fable): 96% used\n",
  "/fake/agy -p /quota": "Gemini Models\tWeekly Limit Remaining\t87%\t2026-03-16T06:52:52Z\n",
  "/fake/cursor-agent about --format json": JSON.stringify({ subscriptionTier: "Ultra" }),
};

function setup(
  installed: readonly string[],
  outputs: Readonly<Record<string, string>> = OUTPUTS,
  errors: Readonly<Record<string, string>> = {},
  extra: Partial<Pick<UsageDeps, "claudeControl" | "cursorPeriod" | "grokBilling" | "codexRateLimits">> = {},
) {
  const db = openDatabase(":memory:");
  migrate(db);
  registerPrimary(db, new Date(START).toISOString());
  let clock = START;
  const runs: string[] = [];
  const usage: UsageDeps = {
    now: () => new Date(clock),
    locate: (bin) => Promise.resolve(installed.includes(bin) ? `/fake/${bin}` : null),
    exec: (path, args) => {
      const command = [path, ...args].join(" ");
      runs.push(command);
      const message = errors[command];
      if (message !== undefined) return Promise.reject(new Error(message));
      const output = outputs[command];
      return output === undefined ? Promise.reject(new Error("failed")) : Promise.resolve(output);
    },
    codexRateLimits: () => {
      runs.push("codex app-server");
      return Promise.resolve({ rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300 }, planType: "pro" } });
    },
    claudeControl: () => Promise.resolve(null),
    cursorPeriod: () => Promise.resolve({}),
    grokBilling: () => Promise.reject(new Error("not signed in")),
    ...extra,
  };
  const services = { db, now: () => new Date(clock), runEnv: {}, usage };
  return { services, runs, advance: (ms: number) => (clock += ms) };
}

describe("listUsage", () => {
  it("reports every agent, and says why when an agent has no figures", async () => {
    const { services } = setup(["claude", "codex", "cursor-agent", "agy"]);
    const { agents, checkedAt } = await listUsage(services, {});
    expect(checkedAt).toBe("2026-03-10T09:00:00.000Z");
    expect(agents.map((agent) => [agent.agent, agent.plan, agent.limits.length, agent.unknown])).toEqual([
      ["claude", null, 2, null],
      ["codex", "Pro", 1, null],
      ["cursor", "Ultra", 0, "Cursor CLI reports no usage"],
      ["grok", null, 0, "Not installed"],
      ["antigravity", null, 1, null],
    ]);
    expect(agents[0]?.limits[0]).toEqual({ name: "All models", usedPercent: 46, resetsAt: "2026-03-10T23:00:00.000Z", window: 300 });
    expect(agents[4]?.limits[0]).toMatchObject({ name: "Gemini", usedPercent: 13 });
  });

  it("names a CLI that fails, prints nothing usable, or has no usage command as unknown", async () => {
    const { services } = setup(["claude", "agy", "grok"], { "/fake/agy -p /quota": "Signed out\n" });
    const { agents } = await listUsage(services, {});
    const unknown = Object.fromEntries(agents.map((agent) => [agent.agent, agent.unknown]));
    expect(unknown).toMatchObject({
      claude: "Couldn't read Claude usage: failed",
      antigravity: "No usage reported",
      grok: "Couldn't read Grok usage: failed",
    });
    expect(agents.every((agent) => agent.unknown === null || agent.limits.length === 0)).toBe(true);
  });

  it("answers from the cache for five minutes, and reads again on refresh", async () => {
    const { services, runs, advance } = setup(["claude"]);
    await listUsage(services, {});
    advance(USAGE_CACHE_MS - 1);
    const cached = await listUsage(services, {});
    expect(cached.checkedAt).toBe("2026-03-10T09:00:00.000Z");
    expect(runs).toHaveLength(1);
    const fresh = await listUsage(services, { refresh: true });
    expect(runs).toHaveLength(2);
    expect(Date.parse(fresh.checkedAt)).toBeGreaterThan(Date.parse(cached.checkedAt));
    advance(USAGE_CACHE_MS);
    await listUsage(services, {});
    expect(runs).toHaveLength(3);
  });

  it("reports a team-managed grok plan as unknown, with no limits", async () => {
    const { services, runs } = setup(["grok"], { "/fake/grok usage --json": "Usage limits are managed by your team.\n" });
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({
      limits: [],
      unknown: "Usage limits are managed by your team",
    });
    expect(runs).toContain("/fake/grok usage --json");
  });

  it("names the grok shell route as unable to report usage", async () => {
    const phrase = "Error: `grok usage` can't show your plan's usage here yet.";
    const { services } = setup(["grok"], {}, { "/fake/grok usage --json": phrase });
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")?.unknown).toBe(
      "Couldn't read Grok usage: Grok cannot report usage here",
    );
  });

  it("keeps a CLI's file path out of the failure phrase", async () => {
    const message = "Command failed: /tmp/secret/claude -p /usage\nbad token at /tmp/secret/claude";
    const { services } = setup(["claude"], {}, { "/fake/claude -p /usage": message });
    const { agents } = await listUsage(services, {});
    const unknown = agents.find((agent) => agent.agent === "claude")?.unknown ?? "";
    expect(unknown.startsWith("Couldn't read Claude usage:")).toBe(true);
    expect(unknown).not.toMatch(/[/\\]/);
    expect(unknown.length).toBeLessThanOrEqual(200);
  });

  it("uses Claude get_usage when the control request answers", async () => {
    const control = {
      subscription_type: "pro",
      rate_limits_available: true,
      rate_limits: { five_hour: { utilization: 11, resets_at: "2026-03-10T12:00:00Z" } },
    };
    const { services, runs } = setup(["claude"], {}, {}, { claudeControl: () => Promise.resolve(control) });
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "claude")).toMatchObject({
      plan: "Pro",
      unknown: null,
      limits: [{ name: "All models", usedPercent: 11, window: 300 }],
    });
    expect(runs).not.toContain("/fake/claude -p /usage");
  });

  it("reads Cursor and Grok figures from their session calls", async () => {
    const end = Date.parse("2026-12-01T00:00:00.000Z");
    const start = Date.parse("2026-11-24T00:00:00.000Z");
    const { services, runs } = setup(
      ["cursor-agent", "grok"],
      OUTPUTS,
      {},
      {
        cursorPeriod: () => Promise.resolve({ billingCycleStart: start, billingCycleEnd: end, planUsage: { totalPercentUsed: 20 } }),
        grokBilling: () =>
          Promise.resolve({
            config: {
              creditUsagePercent: 34,
              currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-24T00:00:00Z", end: "2026-12-01T00:00:00Z" },
            },
          }),
      },
    );
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "cursor")).toMatchObject({
      plan: "Ultra",
      unknown: null,
      limits: [{ name: "Overall", usedPercent: 20, window: 10_080 }],
    });
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({
      unknown: null,
      limits: [{ name: "Weekly", usedPercent: 34, window: 10_080 }],
    });
    expect(runs).not.toContain("/fake/grok usage --json");
  });

  it("names Grok privacy mode and does not fall through to the CLI", async () => {
    const { services, runs } = setup(["grok"], {}, {}, { grokBilling: () => Promise.reject(new Error("privacy mode")) });
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")?.unknown).toBe(
      "Switch your xAI account to Privacy Mode to show Grok usage limits.",
    );
    expect(runs).not.toContain("/fake/grok usage --json");
  });

  it("says when Cursor has no stored session", async () => {
    const { services } = setup(["cursor-agent"], {}, {}, { cursorPeriod: () => Promise.reject(new Error("not signed in")) });
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "cursor")?.unknown).toBe("Not signed in");
  });

  it("reads Grok on the gpu device when that is where it is signed in", async () => {
    const { services } = setup([]);
    const primary = requirePrimary(services.db);
    addSsh(services.db);
    report(services.db, "dev-gpu", "grok", true);
    const calls: string[] = [];
    const { agents } = await listUsage({ ...services, ssh: grokHost(calls) }, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({
      device: "gpu",
      unknown: null,
      limits: [{ name: "Weekly", usedPercent: 34, window: 10_080 }],
    });
    expect(agents.find((agent) => agent.agent === "claude")).toMatchObject({ device: "primary", unknown: "Not installed" });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.startsWith("test-box\n"))).toBe(true);
    expect(primary).not.toBe("dev-gpu");
  });

  it("reads an ssh device when sign-in there is unknown", async () => {
    const { services } = setup([]);
    addSsh(services.db);
    report(services.db, "dev-gpu", "grok", null);
    const { agents } = await listUsage({ ...services, ssh: grokHost([]) }, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({
      device: "gpu",
      limits: [{ name: "Weekly", usedPercent: 34 }],
    });
  });

  it("reads Grok on both the primary and the gpu device when it is signed in on each", async () => {
    const { services } = setup(
      ["grok"],
      {},
      {},
      {
        grokBilling: () =>
          Promise.resolve({
            config: {
              creditUsagePercent: 10,
              currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-24T00:00:00Z", end: "2026-12-01T00:00:00Z" },
            },
          }),
      },
    );
    addSsh(services.db);
    const primary = requirePrimary(services.db);
    report(services.db, primary, "grok", true);
    report(services.db, "dev-gpu", "grok", true);
    const { agents } = await listUsage({ ...services, ssh: grokHost([]) }, {});
    expect(agents.filter((agent) => agent.agent === "grok")).toMatchObject([
      { device: "primary", limits: [{ usedPercent: 10 }] },
      { device: "gpu", limits: [{ usedPercent: 34 }] },
    ]);
  });

  it("keeps a real Grok failure on the primary beside the gpu reading", async () => {
    const { services } = setup(["grok"]);
    addSsh(services.db);
    const primary = requirePrimary(services.db);
    report(services.db, primary, "grok", true);
    report(services.db, "dev-gpu", "grok", true);
    const { agents } = await listUsage({ ...services, ssh: grokHost([]) }, {});
    expect(agents.filter((agent) => agent.agent === "grok")).toMatchObject([
      { device: "primary", unknown: "Couldn't read Grok usage: failed" },
      { device: "gpu", unknown: null },
    ]);
  });

  it("drops a seat that turns out not to be installed when another seat has the agent", async () => {
    const { services } = setup([]);
    addSsh(services.db);
    report(services.db, requirePrimary(services.db), "grok", true);
    report(services.db, "dev-gpu", "grok", true);
    const { agents } = await listUsage({ ...services, ssh: grokHost([]) }, {});
    expect(agents.filter((agent) => agent.agent === "grok")).toMatchObject([{ device: "gpu", unknown: null }]);
  });

  it("says Grok is not installed when detection ran and no device has it", async () => {
    const { services, runs } = setup(["grok"]);
    report(services.db, requirePrimary(services.db), "claude", true);
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({ unknown: "Not installed", limits: [] });
    expect(runs.some((run) => run.includes("grok"))).toBe(false);
  });

  it("says not signed in when every Grok install is signed out", async () => {
    const { services, runs } = setup(["grok"]);
    report(services.db, requirePrimary(services.db), "grok", false);
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({ device: "primary", unknown: "Not signed in" });
    expect(runs.some((run) => run.includes("grok"))).toBe(false);
  });

  it("names a client device that cannot run a usage read", async () => {
    const { services } = setup(["grok"]);
    addDevice(services.db, "dev-client", "other", "client");
    report(services.db, "dev-client", "grok", true);
    const { agents } = await listUsage(services, {});
    expect(agents.find((agent) => agent.agent === "grok")).toMatchObject({
      device: "other",
      unknown: "Couldn't read Grok usage: that device cannot run a usage read",
    });
  });

  it("shows three Claude seats on the primary, an ssh device, and a joined device, each with its own account", async () => {
    const { services } = setup(["claude"], {}, {}, { claudeControl: () => Promise.resolve(claudeControl(11)) });
    const primary = requirePrimary(services.db);
    addSsh(services.db);
    addDevice(services.db, "dev-mac", "mac", "joined");
    report(services.db, primary, "claude", true, "home@example.com");
    report(services.db, "dev-gpu", "claude", true, "gpu@example.com");
    report(services.db, "dev-mac", "claude", true, "mac@example.com");
    const asks = fakeAsks({ "dev-mac": { plan: "Pro", limits: [limit(55)], unknown: null } });
    const { agents } = await listUsage({ ...services, ssh: claudeHost(33), asks }, {});
    expect(agents.filter((agent) => agent.agent === "claude")).toEqual([
      expect.objectContaining({ device: "primary", account: "home@example.com", plan: "Max", limits: [expect.objectContaining({ usedPercent: 11 })] }),
      expect.objectContaining({ device: "gpu", account: "gpu@example.com", plan: null, limits: [expect.objectContaining({ usedPercent: 33 })] }),
      expect.objectContaining({ device: "mac", account: "mac@example.com", plan: "Pro", limits: [expect.objectContaining({ usedPercent: 55 })] }),
    ]);
    expect(asks.calls).toEqual([["dev-mac", "usage.read", { agent: "claude" }]]);
    expect(agents.some((agent) => agent.devices !== undefined || agent.offline !== undefined)).toBe(false);
  });

  it("merges two devices signed in to the same Claude account into one row that names both", async () => {
    const { services } = setup(["claude"], {}, {}, { claudeControl: () => Promise.resolve(claudeControl(11)) });
    const primary = requirePrimary(services.db);
    addDevice(services.db, "dev-mac", "mac", "joined");
    report(services.db, primary, "claude", true, "Person@Example.com");
    report(services.db, "dev-mac", "claude", true, "person@example.com");
    const asks = fakeAsks({ "dev-mac": { plan: "Max", limits: [limit(12)], unknown: null } });
    const { agents } = await listUsage({ ...services, asks }, {});
    const claude = agents.filter((agent) => agent.agent === "claude");
    expect(claude).toHaveLength(1);
    expect(claude[0]).toMatchObject({ device: "primary", devices: ["primary", "mac"], account: "Person@Example.com" });
  });

  it("shows an offline joined device's last reading with its time, or says the device is offline", async () => {
    const { services, advance } = setup([]);
    addDevice(services.db, "dev-mac", "mac", "joined");
    report(services.db, "dev-mac", "claude", true, "mac@example.com");
    const asks = fakeAsks({ "dev-mac": { plan: "Pro", limits: [limit(55)], unknown: null } });
    const first = await listUsage({ ...services, asks }, {});
    expect(first.agents.find((agent) => agent.agent === "claude")).toMatchObject({ device: "mac", limits: [{ usedPercent: 55 }] });
    asks.online = () => false;
    report(services.db, "dev-mac", "codex", true);
    advance(60_000);
    const later = await listUsage({ ...services, asks }, { refresh: true });
    expect(later.agents.find((agent) => agent.agent === "claude")).toMatchObject({
      device: "mac",
      offline: true,
      limits: [{ usedPercent: 55 }],
      checkedAt: first.checkedAt,
    });
    expect(later.agents.find((agent) => agent.agent === "codex")).toMatchObject({ device: "mac", offline: true, unknown: "Device offline", limits: [] });
    expect(later.checkedAt).not.toBe(first.checkedAt);
  });
});

const GROK_BILLING = {
  config: {
    creditUsagePercent: 34,
    currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-24T00:00:00Z", end: "2026-12-01T00:00:00Z" },
  },
};

function requirePrimary(db: ReturnType<typeof openDatabase>): string {
  const id = readPrimary(db);
  if (id === null) throw new Error("missing primary");
  return id;
}

function addSsh(db: ReturnType<typeof openDatabase>): void {
  db.prepare(
    "INSERT INTO devices (id, name, kind, public_key, ssh_alias, paired_at) VALUES ('dev-gpu', 'gpu', 'ssh', NULL, 'test-box', ?)",
  ).run(new Date(START).toISOString());
}

function addDevice(db: ReturnType<typeof openDatabase>, id: string, name: string, kind: "joined" | "client"): void {
  db.prepare("INSERT INTO devices (id, name, kind, public_key, paired_at) VALUES (?, ?, ?, NULL, ?)").run(id, name, kind, new Date(START).toISOString());
}

/** Adds one agent to what the device already reported. */
function report(db: ReturnType<typeof openDatabase>, device: string, name: string, signedIn: boolean | null, identity?: string): void {
  const before = listAgents(db, device)
    .filter((agent) => agent.name !== name)
    .map((agent) => ({ name: agent.name, version: agent.version, signedIn: agent.signedIn, ...(agent.identity === undefined ? {} : { identity: agent.identity }) }));
  const entry = { name, version: "1", signedIn, ...(identity === undefined ? {} : { identity }) };
  applyAgentReport(db, device, [...before, entry], new Date(START).toISOString(), true);
}

function limit(usedPercent: number): UsageLimit {
  return { name: "All models", usedPercent, resetsAt: null, window: 300 };
}

function claudeControl(utilization: number): unknown {
  return { subscription_type: "max", rate_limits_available: true, rate_limits: { five_hour: { utilization } } };
}

type FakeAsks = NonNullable<UsageServices["asks"]> & {
  readonly calls: unknown[][];
  online: (device: string) => boolean;
};

/** A joined device that answers `usage.read` with the given reading. No real link is opened. */
function fakeAsks(readings: Readonly<Record<string, UsageReading>>): FakeAsks {
  const calls: unknown[][] = [];
  return {
    calls,
    online: (device) => readings[device] !== undefined,
    ask: ((device: string, name: string, params: unknown) => {
      calls.push([device, name, params]);
      const reading = readings[device];
      return reading === undefined ? Promise.reject(new Error("offline")) : Promise.resolve(reading);
    }) as FakeAsks["ask"],
  };
}

/** An ssh host whose `claude -p /usage` reports the given percent for the session. */
function claudeHost(used: number): SshScript {
  return (_host, script) => {
    if (script.includes("command -v")) return Promise.resolve({ ok: true, stdout: "/opt/claude\n", stderr: "" });
    if (script.includes("/usage")) return Promise.resolve({ ok: true, stdout: `Current session: ${String(used)}% used\n`, stderr: "" });
    return Promise.resolve({ ok: true, stdout: "", stderr: "" });
  };
}

function grokHost(calls: string[]): SshScript {
  return (host, script) => {
    calls.push(`${host}\n${script}`);
    if (script.includes("command -v")) return Promise.resolve({ ok: true, stdout: "/opt/grok\n", stderr: "" });
    if (script.includes("cli-chat-proxy.grok.com")) {
      return Promise.resolve({ ok: true, stdout: `maru-usage 0\n${JSON.stringify(GROK_BILLING)}`, stderr: "" });
    }
    return Promise.resolve({ ok: true, stdout: "", stderr: "" });
  };
}
