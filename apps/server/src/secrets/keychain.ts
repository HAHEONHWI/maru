import { appendFileSync } from "node:fs";
import { DaemonError } from "../daemon/errors.js";
import { redact, runCommand, type CommandRunner } from "./command.js";
import { KEY_BYTES } from "./format.js";
import { CREDENTIAL_NAME, KEYCHAIN_ACCOUNT } from "./names.js";

/**
 * Test-only. When this is `1` in a test process, resolving the real `security`
 * Keychain throws instead of running it. Ignored outside a test process.
 */
export const KEYCHAIN_GUARD_ENV = "MARU_KEYCHAIN_GUARD";

/**
 * Test-only. With {@link KEYCHAIN_GUARD_ENV} set to `1` in a test process, a
 * value of `linux` selects the non-macOS sealing path when the caller did not
 * pass a platform. Ignored outside a test process.
 */
export const TEST_PLATFORM_ENV = "MARU_TEST_PLATFORM";

/**
 * Test-only. Vitest sets this to a file. Each real `security` Keychain
 * resolution appends one line so the suite can fail if any test resolved it.
 */
export const KEYCHAIN_RESOLUTION_ENV = "MARU_KEYCHAIN_RESOLUTION_FILE";

/**
 * Test-only. The guard test sets this to `1` around the one resolution it
 * expects. Any other resolution is a leak.
 */
export const KEYCHAIN_EXPECT_ENV = "MARU_KEYCHAIN_GUARD_EXPECT";

/**
 * The macOS login Keychain. `get` returns null when the item is absent.
 * Any other failure throws {@link DaemonError} with code `keychain`.
 * The password on the `security` command line is the sealing key. `security`
 * has no stdin for that field, and the command is not logged.
 */
export interface Keychain {
  get(): Promise<Buffer | null>;
  set(key: Buffer): Promise<void>;
}

const NOT_FOUND = 44;

/** How many times this process resolved the real `security` Keychain. */
let realResolutions = 0;

/** Times {@link securityKeychain} was asked to run the real `security` command. */
export function securityKeychainResolutions(): number {
  return realResolutions;
}

/**
 * Put the resolution count back. A guard test calls this after it deliberately
 * resolves the real Keychain and expects the throw.
 */
export function restoreSecurityKeychainResolutionsForTests(count: number): void {
  realResolutions = count;
}

/** True when this environment is a test process that armed the Keychain guard. */
export function keychainGuardActive(env: NodeJS.ProcessEnv | undefined): boolean {
  if (env === undefined) return false;
  if (env[KEYCHAIN_GUARD_ENV] !== "1") return false;
  return env.VITEST === "true" || env.NODE_ENV === "test";
}

export function securityKeychain(run: CommandRunner = runCommand): Keychain {
  if (run === runCommand && keychainGuardActive(process.env)) {
    noteRealResolution();
    throw new DaemonError(
      "keychain",
      "tests must not resolve securityKeychain. Pass a fake keychain or platform linux.",
    );
  }
  return {
    async get() {
      const result = await runSecurity(run, ["find-generic-password", "-s", CREDENTIAL_NAME, "-a", KEYCHAIN_ACCOUNT, "-w"]);
      if (result.status === NOT_FOUND || /could not be found/i.test(result.stderr.toString("utf8"))) {
        return null;
      }
      if (result.status !== 0) {
        throw unavailable(result.stderr, []);
      }
      const password = result.stdout.toString("utf8").replace(/\r?\n$/, "");
      const key = decodeKey(password);
      if (key === null) {
        throw new DaemonError(
          "keychain",
          "the Keychain item maru-sealing-key is not a 32-byte key. Maru will not replace it and does not write a plain-text key file.",
        );
      }
      return key;
    },
    async set(key: Buffer) {
      if (key.length !== KEY_BYTES) {
        throw new DaemonError("keychain", "a sealing key must be 32 bytes");
      }
      const password = key.toString("base64");
      const result = await runSecurity(run, [
        "add-generic-password",
        "-s",
        CREDENTIAL_NAME,
        "-a",
        KEYCHAIN_ACCOUNT,
        "-w",
        password,
        "-U",
      ]);
      if (result.status !== 0) throw unavailable(result.stderr, [key, Buffer.from(password)]);
    },
  };
}

function noteRealResolution(): void {
  realResolutions += 1;
  const file = process.env[KEYCHAIN_RESOLUTION_ENV];
  if (file === undefined || file.length === 0) return;
  const kind = process.env[KEYCHAIN_EXPECT_ENV] === "1" ? "expected" : "leak";
  const stack = new Error("securityKeychain").stack ?? "securityKeychain";
  appendFileSync(file, `${kind} ${stack.replaceAll("\n", "\\n")}\n`);
}

async function runSecurity(run: CommandRunner, args: readonly string[]): Promise<{ readonly status: number; readonly stdout: Buffer; readonly stderr: Buffer }> {
  try {
    return await run("security", args);
  } catch (error) {
    const message = error instanceof Error ? error.message : "security could not be started";
    throw new DaemonError("keychain", `the Keychain could not be read (${message})`, { cause: error });
  }
}

function unavailable(stderr: Buffer, secrets: readonly Buffer[]): DaemonError {
  const detail = redact(stderr.toString("utf8"), secrets);
  const suffix = detail.length > 0 ? `: ${detail}` : "";
  return new DaemonError("keychain", `the Keychain could not be read (security${suffix})`);
}

function decodeKey(password: string): Buffer | null {
  if (password.length === 0 || !/^[A-Za-z0-9+/]+=*$/.test(password)) return null;
  const key = Buffer.from(password, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== password) return null;
  return key;
}
