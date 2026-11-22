import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EventFrame } from "@chaeyn/maru-protocol";
import { pipePty, type PipePtyRecord } from "../accounts/pipe-pty.test-util.js";
import { closeSignIns, setSignInSessionMs } from "../accounts/sign-in.js";
import { callMethod } from "../cli/client.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { FAKE_ACP_AGENT } from "../engines/acp-fake.test-util.js";
import type { Services } from "../protocol/dispatch.js";

export const COPILOT_DEVICE_URL = "https://auth.example.com/login/device";
export const COPILOT_USER_CODE = "ABCD-1234";

export interface FakeEngine {
  readonly bin: string;
  readonly acpArgs: string;
  readonly deviceArgs: string;
  readonly tokenEnv: string;
  readonly deviceOutput: readonly string[];
}

export const FAKE_COPILOT: FakeEngine = {
  bin: "copilot",
  acpArgs: "--acp",
  deviceArgs: "login --device-code",
  tokenEnv: "COPILOT_GITHUB_TOKEN",
  deviceOutput: [
    "\\033[1mGitHub Copilot\\033[0m\\r\\nTo sign in, open https://auth.exam",
    "ple.com/login/device and enter the code ABCD-",
    "1234.\\r\\nWaiting for authorization...\\r\\n",
  ],
};

export const KIRO_DEVICE_URL = "https://auth.example.com/device?user_code=WXYZ-5678";
export const KIRO_USER_CODE = "WXYZ-5678";

export const FAKE_KIRO: FakeEngine = {
  bin: "kiro-cli",
  acpArgs: "acp",
  deviceArgs: "login --use-device-flow",
  tokenEnv: "KIRO_API_KEY",
  deviceOutput: [
    "\\033[2mKiro\\033[0m\\r\\nOpen this URL: https://auth.example.com/dev",
    "ice?user_code=WXYZ-5678\\r\\nCode: WXYZ-",
    "5678\\r\\nWaiting for authorization...\\r\\n",
  ],
};

function fakeCli(engine: FakeEngine, agent: string): string {
  const device = engine.deviceOutput.map((chunk) => `printf '${chunk}'`).join("\n  sleep 0.1\n  ");
  return `#!/bin/sh
dir="$MARU_FAKE_DIR"
echo "$@" >> "$dir/argv"
if [ "$1" = "--version" ]; then echo "1.0.0-test"; exit 0; fi
if [ "$*" = "${engine.acpArgs}" ]; then exec "${process.execPath}" "${agent}"; fi
if [ "$*" = "${engine.deviceArgs}" ]; then
  mode=$(cat "$dir/mode")
  ${device}
  case "$mode" in
    approve) sleep 0.3; printf 'Signed in.\\r\\n'; exit 0 ;;
    deny) sleep 0.3; printf 'Error: the device code expired\\r\\n'; exit 1 ;;
    *) exec sleep 600 ;;
  esac
fi
echo "unexpected arguments" >&2
exit 2
`;
}

export interface CopilotWorld {
  readonly box: string;
  readonly fakeDir: string;
  readonly marks: string;
  readonly work: string;
  readonly home: string;
  readonly dataDir: string;
  readonly runEnv: NodeJS.ProcessEnv;
  readonly record: PipePtyRecord;
  readonly logs: string[];
  readonly frames: EventFrame[];
  readonly cli: { readonly env: NodeJS.ProcessEnv; readonly home: string; readonly platform: "linux" };
  primary: string;
  daemon: RunningDaemon;
  services: Services;
}

const worlds: CopilotWorld[] = [];

export function bootCopilotWorld(installed = true, mode = "hang"): Promise<CopilotWorld> {
  return bootEngineWorld(FAKE_COPILOT, installed, mode);
}

export async function bootEngineWorld(engine: FakeEngine, installed = true, mode = "hang"): Promise<CopilotWorld> {
  const box = mkdtempSync(join(tmpdir(), "test-box-"));
  const fakeDir = join(box, "fake");
  const marks = join(box, "marks");
  const work = join(box, "work");
  const bin = join(box, "bin");
  for (const dir of [fakeDir, marks, work, bin]) mkdirSync(dir, { recursive: true });
  const agent = join(fakeDir, "fake-acp-agent.mjs");
  writeFileSync(agent, FAKE_ACP_AGENT);
  writeFileSync(join(fakeDir, "mode"), mode);
  if (installed) {
    writeFileSync(join(bin, engine.bin), fakeCli(engine, agent));
    chmodSync(join(bin, engine.bin), 0o755);
  }
  const { home, dataDir } = tempHome();
  const runEnv: NodeJS.ProcessEnv = {
    PATH: `${bin}:/usr/bin:/bin`,
    HOME: home,
    MARU_FAKE_DIR: fakeDir,
    ACP_FAKE_MARK: marks,
    ACP_FAKE_ENV: engine.tokenEnv,
  };
  const { spawnPty, record } = pipePty();
  const logs: string[] = [];
  const frames: EventFrame[] = [];
  const world = Object.assign(
    { box, fakeDir, marks, work, home, dataDir, runEnv, record, logs, frames, primary: "", cli: { env: { MARU_HOME: dataDir }, home, platform: "linux" as const } },
    await serve(home, dataDir, runEnv, logs, frames, spawnPty),
  );
  worlds.push(world);
  const { devices } = await callMethod(world.daemon.socketPath, "device.list", {});
  const primary = devices.find((device) => device.kind === "primary");
  if (primary === undefined) throw new Error("missing primary");
  world.primary = primary.id;
  await callMethod(world.daemon.socketPath, "bot.create", { id: "bot-1", name: "Ada" });
  return world;
}

export async function restartCopilotWorld(world: CopilotWorld): Promise<void> {
  await world.daemon.close();
  const { spawnPty } = pipePty();
  Object.assign(world, await serve(world.home, world.dataDir, world.runEnv, world.logs, world.frames, spawnPty));
}

export async function closeCopilotWorlds(): Promise<void> {
  closeSignIns();
  setSignInSessionMs(null);
  for (const world of worlds.splice(0)) {
    await world.daemon.close();
    rmSync(world.box, { recursive: true, force: true });
  }
  removeTempHomes();
}

export async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean, what: string, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function serve(
  home: string,
  dataDir: string,
  runEnv: NodeJS.ProcessEnv,
  logs: string[],
  frames: EventFrame[],
  spawnPty: ReturnType<typeof pipePty>["spawnPty"],
): Promise<{ daemon: RunningDaemon; services: Services }> {
  const held: { services?: Services } = {};
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    env: {},
    stderr: (line) => logs.push(line),
    runEnv,
    workerWatchMs: 100,
    loadPty: () => Promise.resolve(spawnPty),
    ready: (services) => {
      held.services = services;
      services.hub.add({ device: "test-box", sentSeq: Number.MAX_SAFE_INTEGER, send: (frame) => frames.push(frame), close: () => undefined });
    },
  });
  if (held.services === undefined) throw new Error("the daemon did not hand over its services");
  return { daemon, services: held.services };
}
