import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SshScript } from "../agents/ssh.js";
import { readAgent } from "./read.js";
import {
  antigravityQuotaScript,
  codexLimitsScript,
  cursorPeriodScript,
  grokBillingScript,
  parseUsageFrame,
  sshUsageDeps,
  usageLocateScript,
  usageNodeSource,
} from "./remote.js";

const BILLING = {
  config: {
    creditUsagePercent: 34,
    currentPeriod: {
      type: "USAGE_PERIOD_TYPE_WEEKLY",
      start: "2026-11-24T00:00:00.000Z",
      end: "2026-12-01T00:00:00.000Z",
    },
  },
};

describe("parseUsageFrame", () => {
  it("reads a json frame and the status lines", () => {
    expect(parseUsageFrame(`maru-usage 0\n${JSON.stringify({ ok: true })}`)).toEqual({ kind: "json", value: { ok: true } });
    expect(parseUsageFrame("maru-usage signed-out\n")).toEqual({ kind: "signed-out" });
    expect(parseUsageFrame("maru-usage privacy\n")).toEqual({ kind: "privacy" });
    expect(parseUsageFrame("maru-usage 0\n{")).toEqual({ kind: "failed" });
    expect(parseUsageFrame("nope")).toEqual({ kind: "failed" });
  });
});

describe("remote usage scripts", () => {
  it("parses as node and does not write the bearer token", () => {
    for (const script of [grokBillingScript(), cursorPeriodScript(), codexLimitsScript("/opt/codex"), antigravityQuotaScript("/opt/agy")]) {
      const source = usageNodeSource(script);
      expect(source).not.toBeNull();
      const dir = mkdtempSync(join(tmpdir(), "maru-usage-"));
      const file = join(dir, "check.js");
      writeFileSync(file, source ?? "");
      execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
      rmSync(dir, { recursive: true, force: true });
    }
    expect(grokBillingScript()).not.toContain("stdout.write(key");
    expect(cursorPeriodScript()).not.toContain("stdout.write(token");
    expect(antigravityQuotaScript("/opt/agy")).not.toContain("stdout.write(token");
    expect(usageLocateScript("grok")).toContain("command -v grok || true");
  });

  it("reads Grok billing json from the ssh host", async () => {
    const scripts: string[] = [];
    const run: SshScript = (host, script) => {
      expect(host).toBe("test-box");
      scripts.push(script);
      if (script.includes("command -v")) return Promise.resolve({ ok: true, stdout: "/opt/grok\n", stderr: "" });
      return Promise.resolve({ ok: true, stdout: `maru-usage 0\n${JSON.stringify(BILLING)}`, stderr: "" });
    };
    const reading = await readAgent("grok", sshUsageDeps("test-box", run, () => new Date("2026-11-25T00:00:00.000Z")));
    expect(reading).toMatchObject({
      unknown: null,
      limits: [{ name: "Weekly", usedPercent: 34, window: 10_080 }],
    });
    expect(scripts.some((script) => script.includes("usage --json"))).toBe(false);
  });

  it("keeps privacy mode and does not fall through to the CLI", async () => {
    const scripts: string[] = [];
    const run: SshScript = (_host, script) => {
      scripts.push(script);
      if (script.includes("command -v")) return Promise.resolve({ ok: true, stdout: "/opt/grok\n", stderr: "" });
      return Promise.resolve({ ok: true, stdout: "maru-usage privacy\n", stderr: "" });
    };
    const reading = await readAgent("grok", sshUsageDeps("test-box", run, () => new Date(0)));
    expect(reading.unknown).toBe("Switch your xAI account to Privacy Mode to show Grok usage limits.");
    expect(scripts.some((script) => script.includes("usage --json"))).toBe(false);
  });
});
