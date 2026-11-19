import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { COMMANDS, parseArgs, run } from "./run.js";

afterEach(() => {
  removeTempHomes();
});

describe("maru commands", () => {
  it("keeps socket clients off the database, and service install local", () => {
    expect(COMMANDS.serve).toBe("daemon");
    expect(COMMANDS.service).toBe("local");
    for (const [name, kind] of Object.entries(COMMANDS)) {
      if (name === "serve") expect(kind).toBe("daemon");
      else if (name === "service") expect(kind).toBe("local");
      else expect(kind).toBe("client");
    }
  });

  it("parses serve flags and rejects a bad port", () => {
    expect(parseArgs(["serve", "--port", "8787", "--host=127.0.0.1"])).toEqual({
      command: "serve",
      port: 8787,
      host: "127.0.0.1",
    });
    expect(parseArgs(["serve", "--port=1"])).toEqual({ command: "serve", port: 1 });
    expect(() => parseArgs(["serve", "--port", "0"])).toThrow(/1 to 65535/);
    expect(() => parseArgs(["serve", "--host", "0.0.0.0", "--nope"])).toThrow(/unknown option/);
    expect(() => parseArgs(["bot", "ls"])).toThrow(/unknown command/);
    expect(parseArgs(["--help"])).toEqual({ command: "help" });
    expect(parseArgs(["unlock"])).toEqual({ command: "unlock" });
    expect(parseArgs(["service", "install"])).toEqual({ command: "service-install" });
    expect(parseArgs(["account", "ls"])).toEqual({ command: "account", account: { action: "ls" } });
    expect(parseArgs(["model", "ls"])).toEqual({ command: "model", model: { action: "ls" } });
    expect(parseArgs(["model", "refresh", "work"])).toEqual({ command: "model", model: { action: "refresh", account: "work" } });
    expect(() => parseArgs(["model", "ls", "work", "extra"])).toThrow(/maru model ls/);
    expect(parseArgs(["account", "add", "work", "--provider", "openai", "--label", "Work", "--base-url", "https://example.test/v1"])).toEqual({
      command: "account",
      account: { action: "add", id: "work", provider: "openai", label: "Work", baseUrl: "https://example.test/v1" },
    });
    expect(() => parseArgs(["account", "add", "work", "--provider", "anthropic", "--label", "Work", "--key", "secret-value"])).toThrow(
      /not from an argument/,
    );
    expect(() => parseArgs(["unlock", "secret"])).toThrow(/not from an argument/);
    expect(() => parseArgs(["service"])).toThrow(/maru service install/);
    expect(() => parseArgs(["service", "install", "--now"])).toThrow(/no arguments/);
  });

  it("prints usage for help and unknown commands", async () => {
    const { home, dataDir } = tempHome();
    const env = { MARU_HOME: dataDir };
    const help = await run(["--help"], { env, home });
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("usage: maru");
    expect(help.stdout).toContain("unlock");
    expect(help.stdout).toContain("service install");
    expect(help.stdout).toContain("account ls");
    expect(help.stdout).toContain("model ls");

    const unknown = await run(["bot", "ls"], { env, home });
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stderr).toMatch(/unknown command/);

    const refused = await run(["serve", "--host", "192.0.2.10"], {
      env,
      home,
      platform: "linux",
      signal: AbortSignal.abort(),
    });
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatch(/loopback/);

    const join = await run(["serve", "--join", "primary.example"], {
      env,
      home,
      platform: "linux",
      signal: AbortSignal.abort(),
    });
    expect(join.exitCode).toBe(1);
    expect(join.stderr).toMatch(/not available yet/);
  });
});
