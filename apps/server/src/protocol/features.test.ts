import { EVENT_NAMES, METHOD_NAMES } from "@chaeyn/maru-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";

const running: RunningDaemon[] = [];

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

async function serve(): Promise<RunningDaemon> {
  const { home, dataDir } = tempHome();
  const daemon = await startDaemon({ dataDir, home, port: 0, platform: "linux", env: {}, stderr: () => undefined });
  running.push(daemon);
  return daemon;
}

describe("feature lists", () => {
  it("answers app.version with the methods it handles and the events it may send", async () => {
    const daemon = await serve();
    const answer = await callMethod(daemon.socketPath, "app.version", { version: "0.1.0", minServer: "0.1.0" });
    expect(answer.features).toContain("hello");
    expect(answer.features).toContain("vault.call");
    expect(answer.features).toContain("features.report");
    expect(answer.features?.every((name) => (METHOD_NAMES as string[]).includes(name))).toBe(true);
    expect(answer.events).toEqual(EVENT_NAMES);
  });

  it("takes a request list only from a joined device", async () => {
    const daemon = await serve();
    await expect(callMethod(daemon.socketPath, "features.report", { deviceRequests: ["device.ping"] })).rejects.toThrow(
      "features.report runs for a joined device",
    );
  });
});
