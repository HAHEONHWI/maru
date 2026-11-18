import { DaemonError } from "../daemon/errors.js";
import { redact, runCommand, type CommandRunner } from "./command.js";
import { KEY_BYTES } from "./format.js";
import { CREDENTIAL_NAME, KEYCHAIN_ACCOUNT } from "./names.js";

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

export function securityKeychain(run: CommandRunner = runCommand): Keychain {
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
