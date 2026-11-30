import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../cli/run.js";
import { deleteSealingKey } from "../primary/back.js";
import { errorCode } from "../daemon/errors.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { freePort, removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { runCommand, type CommandRunner } from "./command.js";
import {
  KEYCHAIN_EXPECT_ENV,
  KEYCHAIN_GUARD_ENV,
  KEYCHAIN_RESOLUTION_ENV,
  TEST_PLATFORM_ENV,
  keychainGuardActive,
  restoreSecurityKeychainResolutionsForTests,
  securityKeychain,
  securityKeychainResolutions,
  type Keychain,
} from "./keychain.js";
import { openSecretStore, secretsFile } from "./store.js";

const running: RunningDaemon[] = [];
const quiet = () => undefined;

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("keychain guard", () => {
  it("does not resolve securityKeychain when a test injects linux or a fake keychain", async () => {
    expect(keychainGuardActive(process.env)).toBe(true);
    const before = securityKeychainResolutions();
    await withDarwin(async () => {
      const { home, dataDir } = tempHome();
      await mkdir(dataDir, { recursive: true });

      const linux = await openSecretStore({
        filePath: secretsFile(dataDir),
        env: {},
        platform: "linux",
      });
      expect(linux.source()).toBe("none");
      expect(linux.reason()).toMatch(/systemd credential/);
      await linux.close();

      const fake: Keychain = {
        get: () => Promise.resolve(null),
        set: () => Promise.resolve(),
      };
      const keyed = await openSecretStore({
        filePath: secretsFile(join(dataDir, "keyed")),
        env: {},
        platform: "darwin",
        keychain: fake,
      });
      expect(keyed.source()).toBe("keychain");
      await keyed.close();

      const calls: string[] = [];
      const runner: CommandRunner = (command) => {
        calls.push(command);
        return Promise.resolve({ status: 44, stdout: Buffer.alloc(0), stderr: Buffer.from("not found") });
      };
      securityKeychain(runner);
      expect(calls).toEqual([]);

      const viaEnv = await openSecretStore({
        filePath: secretsFile(join(dataDir, "env")),
        env: {
          VITEST: "true",
          [KEYCHAIN_GUARD_ENV]: "1",
          [TEST_PLATFORM_ENV]: "linux",
        },
      });
      expect(viaEnv.reason()).toMatch(/systemd credential/);
      await viaEnv.close();

      const daemon = await startDaemon({
        dataDir: join(home, "daemon"),
        home,
        port: 0,
        env: {},
        platform: "linux",
        stderr: quiet,
      });
      running.push(daemon);
      expect(daemon.secrets.reason()).toMatch(/systemd credential/);

      const port = await freePort();
      const served = await run(["serve", "--port", String(port)], {
        env: { MARU_HOME: join(home, "cli") },
        home,
        platform: "linux",
        signal: AbortSignal.abort(),
        stderr: quiet,
      });
      expect(served.exitCode).toBe(0);
      expect(served.stderr).toBe("");
    });
    expect(securityKeychainResolutions()).toBe(before);
  });

  it("fails when a test resolves securityKeychain on darwin", async () => {
    const file = process.env[KEYCHAIN_RESOLUTION_ENV];
    expect(file).toBeTruthy();
    await withDarwin(async () => {
      const { home, dataDir } = tempHome();
      await mkdir(dataDir, { recursive: true });

      await expectRealResolution(async () => {
        await expect(openSecretStore({
          filePath: secretsFile(dataDir),
          env: {},
        })).rejects.toThrow(/securityKeychain/);
      });

      await expectRealResolution(async () => {
        await expect(startDaemon({
          dataDir: join(home, "bare"),
          home,
          port: 0,
          env: {},
          stderr: quiet,
        })).rejects.toThrow(/securityKeychain/);
      });

      await expectRealResolution(async () => {
        await expect(deleteSealingKey({
          platform: "darwin",
          home,
          env: {},
          run: runCommand,
        })).rejects.toThrow(/securityKeychain/);
      });

      await expectRealResolution(async () => {
        const failed = await run(["serve"], {
          env: { MARU_HOME: join(home, "cli") },
          home,
          signal: AbortSignal.abort(),
          stderr: quiet,
        });
        expect(failed.exitCode).toBe(1);
        expect(failed.stderr).toMatch(/securityKeychain/);
        expect(failed.stdout).toBe("");
      });
    });

    const text = readResolution(file ?? "");
    expect(text.startsWith("ready\n")).toBe(true);
    expect(text).toMatch(/^expected /m);
    expect(text).not.toMatch(/^leak /m);
  });
});

async function expectRealResolution(body: () => Promise<void>): Promise<void> {
  const previous = process.env[KEYCHAIN_EXPECT_ENV];
  process.env[KEYCHAIN_EXPECT_ENV] = "1";
  const before = securityKeychainResolutions();
  try {
    await body();
    expect(securityKeychainResolutions()).toBeGreaterThan(before);
  } finally {
    process.env[KEYCHAIN_EXPECT_ENV] = previous ?? "";
    restoreSecurityKeychainResolutionsForTests(before);
  }
}

function readResolution(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "";
    throw error;
  }
}

async function withDarwin(body: () => Promise<void>): Promise<void> {
  const previous = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", {
    value: "darwin",
    configurable: true,
    enumerable: true,
    writable: false,
  });
  try {
    await body();
  } finally {
    if (previous !== undefined) Object.defineProperty(process, "platform", previous);
  }
}
