import { DaemonError } from "../daemon/errors.js";
import { dataPaths } from "../daemon/paths.js";
import { prepareArrival, probeTarget } from "../primary/target.js";
import { receiveBundle, type TargetService } from "../primary/receive.js";
import { followPrimary } from "../primary/follow.js";
import { retireSource } from "../primary/retire.js";
import { readStdin } from "../secrets/passphrase.js";
import { LAUNCHD_LABEL, SYSTEMD_UNIT } from "../service/install.js";
import { runCommand, type CommandRunner } from "../secrets/command.js";
import { fetchStatus } from "./client.js";
import type { PrimaryHostArgs } from "./primary.js";

const WAIT_MS = 30_000;

export interface PrimaryHostOptions {
  readonly dataDir: string;
  readonly platform: NodeJS.Platform;
  readonly stdinText?: string;
  readonly run?: CommandRunner;
  readonly uid?: number;
  /** Installs and starts the service, as `maru service install` does. */
  readonly installService: () => Promise<void>;
}

/**
 * The host commands of a move: `prepare` and `receive` on the target,
 * `retire` on the source, and `follow` on a joined device.
 */
export async function runPrimaryHost(
  args: PrimaryHostArgs,
  options: PrimaryHostOptions,
): Promise<{ readonly exitCode: number; readonly stdout: string }> {
  const run = options.run ?? runCommand;
  const probe = { dataDir: options.dataDir, platform: options.platform, run };
  if (args.action === "retire") {
    const joined = await retireSource({
      dataDir: options.dataDir,
      service: targetService(options, run),
    });
    return {
      exitCode: 0,
      stdout: `This computer is now a joined device of ${joined.primary}.\n`,
    };
  }
  if (args.action === "follow") {
    const primary = await followPrimary({
      dataDir: options.dataDir,
      reach: args.reach,
      service: targetService(options, run),
    });
    return { exitCode: 0, stdout: `This device now follows ${primary}.\n` };
  }
  if (args.action === "prepare") {
    const facts =
      args.move === null
        ? await probeTarget(probe)
        : await prepareArrival(probe);
    return { exitCode: 0, stdout: `${JSON.stringify(facts)}\n` };
  }
  const token = (options.stdinText ?? (await readStdin())).trim();
  if (token.length === 0)
    throw new DaemonError(
      "refused",
      "receive reads the bundle token on standard input",
    );
  const arrival = await receiveBundle({
    dataDir: options.dataDir,
    move: args.move,
    from: args.from,
    token,
    service: targetService(options, run),
  });
  return {
    exitCode: 0,
    stdout: `Received move ${arrival.move.id}. This device holds the copy until the hand-over.\n`,
  };
}

function targetService(
  options: PrimaryHostOptions,
  run: CommandRunner,
): TargetService {
  const socket = dataPaths(options.dataDir).socketPath;
  return {
    stop: async () => {
      if (!(await answers(socket))) return;
      if (options.platform === "linux")
        await run("systemctl", ["--user", "stop", SYSTEMD_UNIT]);
      if (options.platform === "darwin")
        await run("launchctl", [
          "bootout",
          `gui/${String(options.uid ?? process.getuid?.() ?? 0)}/${LAUNCHD_LABEL}`,
        ]);
      await waitUntil(async () => !(await answers(socket)));
    },
    start: async () => {
      await options.installService();
      await waitUntil(() => answers(socket));
    },
  };
}

async function answers(socket: string): Promise<boolean> {
  try {
    await fetchStatus(socket);
    return true;
  } catch (error) {
    if (error instanceof DaemonError && error.code === "unreachable")
      return false;
    throw error;
  }
}

async function waitUntil(done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await done())) {
    if (Date.now() > deadline)
      throw new DaemonError(
        "unavailable",
        "Maru Server did not answer in time",
      );
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
