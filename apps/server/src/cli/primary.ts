import type { Move, MoveSignIn, Reach, Result } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { DEFAULT_PORT } from "../daemon/paths.js";
import { callMethod } from "./client.js";
import { deviceIdFor } from "./device-ref.js";

const CHECK_TIMEOUT_MS = 60_000;

export type PrimaryArgs =
  | {
      readonly action: "check";
      readonly device: string;
      readonly reach?: Reach;
    }
  | { readonly action: "status" };

export interface PrimaryOutput {
  readonly exitCode: number;
  readonly stdout: string;
}

export const PRIMARY_USAGE = `  primary check <device> [--reach <url>|ssh:<host>[:<port>]]   what stops moving the main device there
  primary status                       the move in progress or the last one
`;

export function parsePrimaryArgs(argv: readonly string[]): PrimaryArgs {
  const [action, ...rest] = argv;
  if (action === "status") {
    if (rest.length > 0)
      throw new UsageError("primary status takes no arguments");
    return { action };
  }
  if (action !== "check")
    throw new UsageError("usage: maru primary check | status");
  const [device, flag, value, ...extra] = rest;
  if (device === undefined || device.startsWith("--"))
    throw new UsageError(
      "usage: maru primary check <device> [--reach <reach>]",
    );
  if (flag === undefined) return { action, device };
  if (flag !== "--reach" || value === undefined || extra.length > 0) {
    throw new UsageError(
      "usage: maru primary check <device> [--reach <reach>]",
    );
  }
  return { action, device, reach: parseReach(value) };
}

/** A reach on the command line: a ws or wss URL, or `ssh:<host>` with an optional `:<port>`. */
export function parseReach(value: string): Reach {
  if (/^wss?:\/\/\S+$/.test(value)) return { kind: "address", url: value };
  const ssh = /^ssh:([^:\s]+)(?::(\d{1,5}))?$/.exec(value);
  const port = ssh?.[2] === undefined ? DEFAULT_PORT : Number(ssh[2]);
  if (ssh?.[1] === undefined || port < 1 || port > 65_535) {
    throw new UsageError(
      `${value} is not a reach; give a ws:// or wss:// URL, or ssh:<host>[:<port>]`,
    );
  }
  return { kind: "ssh", host: ssh[1], port };
}

export async function runPrimary(
  args: PrimaryArgs,
  socketPath: string,
  env?: NodeJS.ProcessEnv,
): Promise<PrimaryOutput> {
  if (args.action === "status") {
    const { move } = await callMethod(
      socketPath,
      "primary.status",
      {},
      undefined,
      env,
    );
    return { exitCode: 0, stdout: formatMove(move) };
  }
  const target = await deviceIdFor(socketPath, env, args.device);
  const reach = args.reach ?? (await defaultReach(socketPath, env, target));
  const checked = await callMethod(
    socketPath,
    "primary.check",
    { target, reach },
    CHECK_TIMEOUT_MS,
    env,
  );
  return {
    exitCode: checked.blockers.length > 0 ? 1 : 0,
    stdout: formatCheck(checked),
  };
}

/** An ssh device is reached at its alias. Any other device needs `--reach`. */
async function defaultReach(
  socketPath: string,
  env: NodeJS.ProcessEnv | undefined,
  id: string,
): Promise<Reach> {
  const { devices } = await callMethod(
    socketPath,
    "device.list",
    {},
    undefined,
    env,
  );
  const device = devices.find((entry) => entry.id === id);
  if (device?.kind === "ssh")
    return { kind: "ssh", host: device.sshAlias, port: DEFAULT_PORT };
  throw new UsageError(
    `give --reach for ${device?.name ?? id}: how will Maru reach it?`,
  );
}

export function formatCheck(checked: Result<"primary.check">): string {
  const lines =
    checked.blockers.length === 0
      ? ["Nothing blocks the move."]
      : ["Blockers:"];
  for (const blocker of checked.blockers)
    lines.push(`  ${blocker.on}: ${blocker.text}`);
  if (checked.notes.length > 0)
    lines.push("Notes:", ...checked.notes.map((note) => `  ${note}`));
  if (checked.signIns.length > 0)
    lines.push(
      "Sign-ins (source | target):",
      ...checked.signIns.map(formatSignIn),
    );
  return `${lines.join("\n")}\n`;
}

function formatSignIn(row: MoveSignIn): string {
  const line = `  ${row.name}  ${side(row.source)} | ${side(row.target)}`;
  return row.signInAfter
    ? `${line}  sign in on the target after the move`
    : line;
}

function side(agent: MoveSignIn["source"]): string {
  if (agent === null) return "not installed";
  if (agent.signedIn === null) return `${agent.version}, sign-in unknown`;
  return `${agent.version}, ${agent.signedIn ? "signed in" : "not signed in"}`;
}

export function formatMove(move: Move | null): string {
  if (move === null) return "No move.\n";
  const lines = [
    `move ${move.id} to ${move.target.name}: ${move.phase}`,
    `  started ${move.startedAt}`,
  ];
  if (move.handedOverAt !== null)
    lines.push(`  handed over ${move.handedOverAt}`);
  if (move.keepUntil !== null)
    lines.push(`  copy kept until ${move.keepUntil}`);
  if (move.reason !== null) lines.push(`  ${move.reason}`);
  return `${lines.join("\n")}\n`;
}
