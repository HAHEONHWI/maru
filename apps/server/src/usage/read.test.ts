import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseClaudeControl, parseCodexRateLimits } from "./parse.js";
import { cursorAccessToken, cursorAuthFile, cursorEndpoint, grokAuthKey, readFailure, systemUsageDeps } from "./read.js";

const HOME = "/home/test";
const NOW = new Date("2026-03-10T09:00:00.000Z");

describe("cursorAuthFile", () => {
  it("follows the CLI's platform path", () => {
    expect(cursorAuthFile("linux", {}, HOME)).toBe("/home/test/.config/cursor/auth.json");
    expect(cursorAuthFile("linux", { XDG_CONFIG_HOME: "/xdg" }, HOME)).toBe("/xdg/cursor/auth.json");
    expect(cursorAuthFile("darwin", {}, HOME)).toBe("/home/test/.cursor/auth.json");
    expect(cursorAuthFile("win32", { APPDATA: "/appdata" }, HOME)).toBe("/appdata/Cursor/auth.json");
  });
});

describe("cursorEndpoint", () => {
  it("uses the default dashboard host unless the environment names one", () => {
    expect(cursorEndpoint({})).toBe("https://api2.cursor.sh");
    expect(cursorEndpoint({ CURSOR_API_ENDPOINT: "http://127.0.0.1:9/" })).toBe("http://127.0.0.1:9");
  });
});

describe("grokAuthKey", () => {
  const client = "https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828";

  it("reads the default sign-in key and skips other deployments", () => {
    const auth = join(HOME, ".grok", "auth.json");
    const files = new Map<string, string>([[auth, JSON.stringify({ [client]: { auth_mode: "oidc", key: "fixture-key" } })]]);
    const read = (path: string) => files.get(path) ?? null;
    expect(grokAuthKey({}, read, HOME)).toBe("fixture-key");
    expect(grokAuthKey({ XAI_API_KEY: "fixture" }, read, HOME)).toBeNull();
    expect(grokAuthKey({ GROK_CLI_CHAT_PROXY_BASE_URL: "http://127.0.0.1:9" }, read, HOME)).toBeNull();
    files.set(join(HOME, ".grok", "config.toml"), "[auth]\nmode = 'custom'\n");
    expect(grokAuthKey({}, read, HOME)).toBeNull();
  });

  it("ignores an API-key entry and a file with no key", () => {
    const auth = join(HOME, ".grok", "auth.json");
    const read = (path: string) => (path === auth ? JSON.stringify({ [client]: { auth_mode: "api_key", key: "fixture-key" } }) : null);
    expect(grokAuthKey({}, read, HOME)).toBeNull();
    expect(cursorAccessToken({ accessToken: " fixture-token " })).toBe("fixture-token");
    expect(cursorAccessToken({})).toBeNull();
  });
});

describe("readFailure", () => {
  it("drops a bearer token and a file path from the phrase", () => {
    const phrase = readFailure("cursor", new Error("Authorization bearer fixture-token-value at /tmp/secret/cursor"));
    expect(phrase.startsWith("Couldn't read Cursor usage:")).toBe(true);
    expect(phrase).not.toContain("fixture-token");
    expect(phrase).not.toMatch(/[/\\]/);
  });
});

describe("systemUsageDeps", () => {
  it("speaks Codex app-server and Claude get_usage to a stand-in CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "usage-cli-"));
    const env = { PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` };
    const deps = systemUsageDeps(env, () => NOW);
    const codex = script(dir, "codex-stand-in", codexBody);
    const claude = script(dir, "claude-stand-in", claudeBody);
    const limits = await deps.codexRateLimits(codex);
    expect(parseCodexRateLimits(limits, NOW).limits[0]).toMatchObject({ usedPercent: 3, window: 300 });
    const control = await deps.claudeControl(claude);
    expect(parseClaudeControl(control)).toMatchObject({ answered: true, plan: "Pro", limits: [{ usedPercent: 4 }] });
  });

  it("calls Cursor with the stored token and keeps that token out of errors", async () => {
    const dir = mkdtempSync(join(tmpdir(), "usage-home-"));
    mkdirSync(join(dir, ".config", "cursor"), { recursive: true });
    writeFileSync(join(dir, ".config", "cursor", "auth.json"), JSON.stringify({ accessToken: "fixture-token" }));
    const seen: string[] = [];
    const server = await listen((req, res) => {
      seen.push(req.headers.authorization ?? "");
      if (req.url?.includes("/fail/")) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("nope fixture-token");
        return;
      }
      const end = Date.parse("2026-12-01T00:00:00.000Z");
      res.end(JSON.stringify({ billingCycleStart: end - 604_800_000, billingCycleEnd: end, planUsage: { totalPercentUsed: 20 } }));
    });
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${String(port)}`;
    try {
      const ok = systemUsageDeps({ HOME: dir, CURSOR_API_ENDPOINT: base }, () => NOW);
      await expect(ok.cursorPeriod()).resolves.toMatchObject({ planUsage: { totalPercentUsed: 20 } });
      const denied = systemUsageDeps({ HOME: dir, CURSOR_API_ENDPOINT: `${base}/fail` }, () => NOW);
      await expect(denied.cursorPeriod()).rejects.toThrow(/the usage request failed/);
      await denied.cursorPeriod().catch((error: unknown) => {
        expect(String(error)).not.toContain("fixture-token");
      });
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
    expect(seen.every((header) => header === "Bearer fixture-token")).toBe(true);
  });
});

function script(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
  return path;
}

const codexBody = `
const { createInterface } = require("node:readline");
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method !== "account/rateLimits/read") return;
  const result = { rateLimits: { planType: "plus", primary: { usedPercent: 3, windowDurationMins: 300, resetsAt: 1800000000 } } };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;

const claudeBody = `
const { createInterface } = require("node:readline");
createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.type !== "control_request" || !msg.request || msg.request.subtype !== "get_usage") return;
  const response = { rate_limits_available: true, subscription_type: "pro", rate_limits: { five_hour: { utilization: 4, resets_at: null } } };
  const envelope = { type: "control_response", response: { subtype: "success", request_id: msg.request_id, response } };
  process.stdout.write(JSON.stringify(envelope) + "\\n");
});
`;

function listen(onRequest: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  const server = createServer(onRequest);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(server);
    });
  });
}
