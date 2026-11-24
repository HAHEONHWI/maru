import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Reach } from "@chaeyn/maru-protocol";
import { freeLocalPort } from "@chaeyn/maru-runner";
import { callMethod } from "../cli/client.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import type { DaemonStatus } from "../daemon/status.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { newDeviceKey, readJoin, type DeviceKey } from "../join/files.js";
import { reachText } from "../join/primary.js";
import { connectAs } from "./dial.js";
import { followPrimary } from "./follow.js";
import { KEEP_MS } from "./lock.js";
import {
  API_KEY,
  carry,
  countsOf,
  serve,
  sourceWithData,
  stopDaemon,
  stopDaemons,
  targetSide,
  type Daemon,
  type TargetSide,
} from "./move.test-util.js";
import { movedCopy, retireSource } from "./retire.js";

type Joined = RunningDaemon & { status(): DaemonStatus };

const HANDED_OVER = ["locked", "carried"] as const;
const others: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of others.splice(0)) await daemon.close();
  await stopDaemons();
  removeTempHomes();
});

/** A source with a fixed port, whose retire turns it into a joined device on that same port, as the service would. */
interface Moving {
  readonly source: Daemon & {
    readonly dataDirPath: string;
    readonly home: string;
    readonly primary: string;
  };
  readonly target: TargetSide;
  readonly reach: Reach;
  /** The old main device as a joined daemon, once retire started it. */
  readonly retired: () => Joined | null;
  readonly retiring: () => Promise<void>;
}

async function moving(
  options: { readonly retire?: boolean } = {},
): Promise<Moving> {
  const target = targetSide(await freeLocalPort());
  const reach: Reach = {
    kind: "address",
    url: `ws://127.0.0.1:${String(target.port)}/`,
  };
  const port = await freeLocalPort();
  let joined: Joined | null = null;
  let retiring: Promise<void> = Promise.resolve();
  const holder: { source?: Moving["source"] } = {};
  const source = await sourceWithData(
    target,
    {},
    {
      port,
      retire: () => {
        const current = holder.source;
        if (current === undefined || options.retire === false) return;
        retiring = retireSource({
          dataDir: current.dataDirPath,
          service: {
            stop: () => stopDaemon(current.daemon),
            start: async () => {
              joined = await startJoined(
                current.dataDirPath,
                current.home,
                reach,
                port,
              );
            },
          },
        }).then(() => undefined);
      },
    },
  );
  holder.source = source;
  return {
    source,
    target,
    reach,
    retired: () => joined,
    retiring: () => retiring,
  };
}

async function startJoined(
  dataDir: string,
  home: string,
  reach: Reach,
  port: number,
  code?: string,
): Promise<Joined> {
  const daemon = await startDaemon({
    dataDir,
    home,
    port,
    join: reachText(reach),
    retryMs: 20,
    stderr: () => undefined,
    ...(code === undefined ? {} : { code }),
  });
  others.push(daemon);
  if (!("status" in daemon)) throw new Error("not a joined daemon");
  return daemon as Joined;
}

async function stopJoined(daemon: RunningDaemon): Promise<void> {
  others.splice(others.indexOf(daemon), 1);
  await daemon.close();
}

/** A joined device of the source, paired before the move. */
async function joinedDevice(
  source: Daemon,
  port: number,
): Promise<{ daemon: Joined; dataDir: string; home: string }> {
  const issued = await callMethod(source.daemon.socketPath, "device.add", {
    name: "test-laptop",
    kind: "joined",
    key: randomUUID(),
  });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const { home, dataDir } = tempHome();
  const reach: Reach = {
    kind: "address",
    url: `ws://127.0.0.1:${String(port)}/`,
  };
  const daemon = await startJoined(dataDir, home, reach, 0, issued.code);
  await until(() => daemon.status().join?.state === "connected");
  return { daemon, dataDir, home };
}

/** An app paired with the source, so the old main device knows its key at the move. */
async function pairedApp(source: Daemon): Promise<{
  readonly device: string;
  readonly key: DeviceKey;
}> {
  const issued = await callMethod(source.daemon.socketPath, "device.add", {
    name: "test-app",
    kind: "client",
    key: randomUUID(),
  });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const key = newDeviceKey();
  const response = await fetch(
    `http://127.0.0.1:${String(source.daemon.port)}/pair`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: issued.code,
        publicKey: key.publicKey,
        name: "test-app",
        kind: "client",
      }),
    },
  );
  const body = (await response.json()) as { device: string };
  return { device: body.device, key };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out");
}

function deviceIds(devices: readonly { readonly id: string }[]): string[] {
  return devices.map((device) => device.id).sort();
}

describe("handing over the main device", () => {
  it("ends with the target as the primary and the source as a joined device connected to it, with every id unchanged", async () => {
    const { source, target, reach, retired, retiring } = await moving();
    const before = deviceIds(
      (await callMethod(source.daemon.socketPath, "device.list", {})).devices,
    );
    const counts = countsOf(source.dataDirPath);

    const moved = await carry(source, "move-1", false, reach, HANDED_OVER);
    expect(moved.phase).toBe("handed-over");
    expect(
      Date.parse(moved.keepUntil ?? "") - Date.parse(moved.handedOverAt ?? ""),
    ).toBe(KEEP_MS);
    await until(() => retired() !== null);
    await retiring();

    const primary = target.daemon;
    if (primary === null) throw new Error("the target did not start");
    const socket = primary.daemon.socketPath;
    expect(await callMethod(socket, "primary.status", {})).toMatchObject({
      move: { id: "move-1", phase: "handed-over" },
    });
    expect(primary.services.move.refusal()).toBeNull();
    await callMethod(socket, "bot.create", { id: "bot-2", name: "New" });
    expect(await primary.services.secrets.get("acct-key")).toBe(API_KEY);

    const old = retired();
    await until(() => old?.status().join?.state === "connected");
    const devices = (await callMethod(socket, "device.list", {})).devices;
    expect(deviceIds(devices)).toEqual(before);
    expect(
      devices.find((device) => device.id === source.primary),
    ).toMatchObject({ kind: "joined", state: "online" });
    expect(devices.find((device) => device.id === "dev-ssh")?.kind).toBe(
      "primary",
    );
    expect(countsOf(movedCopy(source.dataDirPath))).toEqual(counts);
    expect(existsSync(`${source.dataDirPath}.move.key`)).toBe(false);
    expect(await readJoin(source.dataDirPath)).toMatchObject({
      device: source.primary,
      reach,
    });
  });

  it("never has both daemons accept a write while the move runs", async () => {
    const { source, target, reach, retired } = await moving();
    const both: string[] = [];
    const sampling = { on: true };
    const sampler = (async () => {
      while (sampling.on) {
        const sourceWrites = source.services.move.refusal() === null;
        const targetWrites =
          target.daemon !== null &&
          target.daemon.services.move.refusal() === null;
        if (sourceWrites && targetWrites)
          both.push(String(source.services.move.current()?.phase));
        await new Promise((resolve) => setImmediate(resolve));
      }
    })();
    const moved = await carry(source, "move-1", false, reach, HANDED_OVER);
    await until(() => retired() !== null);
    sampling.on = false;
    await sampler;
    expect(moved.phase).toBe("handed-over");
    expect(target.daemon?.services.move.refusal()).toBeNull();
    expect(both).toEqual([]);
  });

  it("answers moved with the name and the address to a key paired at the move, and refuses an unknown key", async () => {
    const { source, reach, retired } = await moving();
    const app = await pairedApp(source);
    const port = source.daemon.port;
    await carry(source, "move-1", false, reach, HANDED_OVER);
    await until(() => retired() !== null);

    const url = `ws://127.0.0.1:${String(port)}/`;
    const day = new Date().toISOString().slice(0, 10);
    await expect(
      connectAs(url, { device: app.device, privateKey: app.key.privateKey }),
    ).rejects.toThrow(`the primary moved to test-box on ${day}`);
    const stranger = newDeviceKey();
    await expect(
      connectAs(url, { device: app.device, privateKey: stranger.privateKey }),
    ).rejects.toThrow("unauthorized");
  });

  it("leaves the source as the main device with its data when the target does not take over", async () => {
    const { source, target } = await moving();
    const other = targetSide();
    const unrelated = await serve(other.dataDir, other.home);
    const reach: Reach = {
      kind: "address",
      url: `ws://127.0.0.1:${String(unrelated.daemon.port)}/`,
    };
    const counts = countsOf(source.dataDirPath);

    const moved = await carry(source, "move-1", false, reach, HANDED_OVER);
    expect(moved.phase).toBe("cancelled");
    expect(moved.reason).toContain("unauthorized");
    expect(source.services.move.refusal()).toBeNull();
    expect(countsOf(source.dataDirPath)).toEqual(counts);
    await callMethod(source.daemon.socketPath, "bot.create", {
      id: "bot-2",
      name: "Source writes again",
    });
    expect(target.daemon?.services.move.refusal()).toBe(
      "This device holds a copy of the main device and waits for the hand-over.",
    );
  });

  it("finishes the move when the source restarts after the commit point", async () => {
    const { source, target, reach, retired } = await moving({ retire: false });
    const moved = await carry(source, "move-1", false, reach, HANDED_OVER);
    expect(moved.phase).toBe("handed-over");
    expect(retired()).toBeNull();

    // A restart before retire: the source is still a primary daemon with the handed-over record.
    await stopDaemon(source.daemon);
    let retires = 0;
    const restarted = await serve(source.dataDirPath, source.home, {
      port: source.daemon.port,
      retire: () => {
        retires += 1;
      },
    });
    await until(() => retires === 1);
    expect(restarted.services.move.refusal()).toBe(
      "The main device moved to test-box.",
    );
    expect(target.daemon?.services.move.refusal()).toBeNull();
  });

  it("lets an online joined device follow an address by itself, and one told later only after maru primary follow", async () => {
    const { source, target, reach, retired } = await moving();
    const port = source.daemon.port;
    const online = await joinedDevice(source, port);
    const late = await joinedDevice(source, port);
    await stopJoined(late.daemon);

    await carry(source, "move-1", false, reach, HANDED_OVER);
    await until(() => retired() !== null);

    expect(await readJoin(online.dataDir)).toMatchObject({
      primary: reachText(reach),
      reach,
    });
    await until(() => online.daemon.status().join?.state === "connected");
    const devices = await callMethod(
      target.daemon?.daemon.socketPath ?? "",
      "device.list",
      {},
    );
    const onlineRecord = await readJoin(online.dataDir);
    expect(
      devices.devices.find((device) => device.id === onlineRecord?.device)
        ?.state,
    ).toBe("online");

    const restarted = await startJoined(
      late.dataDir,
      late.home,
      { kind: "address", url: `ws://127.0.0.1:${String(port)}/` },
      0,
    );
    await until(() => restarted.status().join?.state === "moved");
    expect(restarted.status().join?.movedTo).toBe("test-box");

    const followed: { daemon: Joined | null } = { daemon: null };
    await followPrimary({
      dataDir: late.dataDir,
      reach,
      service: {
        stop: () => stopJoined(restarted),
        start: async () => {
          followed.daemon = await startJoined(
            late.dataDir,
            late.home,
            reach,
            0,
          );
        },
      },
    });
    await until(() => followed.daemon?.status().join?.state === "connected");
  });
});
