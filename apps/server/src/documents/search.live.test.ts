import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { run } from "../cli/run.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";

const running: RunningDaemon[] = [];
const quiet = (): void => undefined;

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("maru artifact search against a daemon", () => {
  it("rewrites a resolved wiki link on write and lists the backlink", async () => {
    const world = openHome();
    const daemon = await world.daemon;
    running.push(daemon);
    const plan = await world.cli(["artifact", "new", "--title", "Plan"]);
    const planId = createdId(plan.stdout);
    const source = await world.cli(["artifact", "new", "--title", "Source", "--body", "start"]);
    const sourceId = createdId(source.stdout);
    const wrote = await world.cli(["artifact", "write", sourceId, "--body", "see [[Plan]] and [[Missing]]"]);
    expect(wrote.exitCode).toBe(0);
    expect((await world.cli(["artifact", "cat", sourceId])).stdout).toBe(`see [Plan](maru://document/${planId}) and [[Missing]]`);
    await delay(1200);
    const links = await world.cli(["artifact", "backlinks", planId]);
    expect(links.exitCode).toBe(0);
    expect(links.stdout).toContain(sourceId);
    expect(links.stdout).toContain("see [Plan](maru://document/");
  }, 30_000);

  it("searches 2000 documents for a three-character word and a two-character word", async () => {
    const world = openHome();
    const daemon = await world.daemon;
    running.push(daemon);
    for (let index = 0; index < 2000; index += 1) {
      const id = `n${String(index)}`;
      await callMethod(daemon.socketPath, "document.create", {
        id,
        kind: "page",
        parent: null,
        position: "a0",
        key: `k-${id}`,
        title: index === 0 ? "Three" : index === 1 ? "Two" : "Filler",
        body: index === 0 ? "alpha k3w omega" : index === 1 ? "alpha zz omega" : "padding",
      });
    }
    const three = await world.cli(["artifact", "search", "k3w"]);
    expect(three.exitCode).toBe(0);
    expect(three.stdout).toMatch(/^n0 /m);
    expect(three.stdout).not.toMatch(/^n1 /m);
    expect(reportedMs(three.stdout)).toBeLessThan(200);
    const two = await world.cli(["artifact", "search", "zz"]);
    expect(two.exitCode).toBe(0);
    expect(two.stdout).toMatch(/^n1 /m);
    expect(two.stdout).not.toMatch(/^n0 /m);
    expect(reportedMs(two.stdout)).toBeLessThan(200);
  }, 180_000);
});

function openHome(): { daemon: Promise<RunningDaemon>; cli: (argv: string[]) => ReturnType<typeof run> } {
  const { home, dataDir } = tempHome();
  const daemon = startDaemon({ dataDir, port: 0, home, platform: "linux", stderr: quiet });
  return { daemon, cli: (argv) => run(argv, { env: { MARU_HOME: dataDir }, home }) };
}

function createdId(stdout: string): string {
  const id = /^created (\S+)\n$/.exec(stdout)?.[1];
  if (id === undefined) throw new Error("document new did not print an id");
  return id;
}

function reportedMs(stdout: string): number {
  const match = /^in (\d+) ms$/m.exec(stdout);
  const digits = match?.[1];
  if (digits === undefined) throw new Error("search did not report its time");
  return Number(digits);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
