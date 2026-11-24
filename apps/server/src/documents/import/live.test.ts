import { afterEach, describe, expect, it } from "vitest";
import { run } from "../../cli/run.js";
import { startDaemon, type RunningDaemon } from "../../daemon/serve.js";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";

const running: RunningDaemon[] = [];
const quiet = (): void => undefined;

afterEach(async () => {
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("maru import synthetic", () => {
  it("prints PASS and opens the report document", async () => {
    const { home, dataDir } = tempHome();
    const daemon = await startDaemon({ dataDir, port: 0, home, platform: "linux", stderr: quiet });
    running.push(daemon);
    const cli = (argv: string[]): ReturnType<typeof run> => run(argv, { env: { MARU_HOME: dataDir }, home });
    const first = await cli(["import", "synthetic", "--label", "Example"]);
    expect(first.exitCode).toBe(0);
    expect(first.stdout.trim().endsWith("PASS")).toBe(true);
    const listed = await cli(["artifact", "ls"]);
    const line = listed.stdout.split("\n").find((item) => item.includes(" Import report"));
    if (line === undefined) throw new Error("report document is missing");
    const id = line.split("  ")[2];
    if (id === undefined || id.length === 0) throw new Error("report document is missing");
    const cat = await cli(["artifact", "cat", id]);
    expect(cat.exitCode).toBe(0);
    expect(cat.stdout).toContain("## Counts");
    expect(cat.stdout).toContain("PASS");
    const second = await cli(["import", "synthetic", "--label", "Example"]);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain("Created: 0");
    expect(second.stdout).toContain("Updated: 0");
    expect(second.stdout.trim().endsWith("PASS")).toBe(true);
  }, 60_000);
});
