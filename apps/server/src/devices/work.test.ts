import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { systemPath } from "../test/system-path.test-util.js";
import { execOnDevice, findOnDevice, readOnDevice, type WorkWorld } from "./work.js";

const SECRET = "piped-secret-value-9f3a";

afterEach(() => {
  removeTempHomes();
});

function world(home: string): WorkWorld {
  return { env: { PATH: systemPath(), HOME: home }, home, findBudgetMs: 2_000 };
}

describe("work on this device", () => {
  it("runs a command, pipes a file or a command, lists, and reads without the secret", async () => {
    const { home } = tempHome();
    await writeFile(join(home, "secret.txt"), `${SECRET}\n`);
    await writeFile(join(home, "AuthKey_TEST.p8"), "key\n");
    await mkdir(join(home, "notes"));
    await writeFile(join(home, "notes", "config.toml"), "name = \"test\"\npassword = hunter-two\n");
    await writeFile(join(home, "blob.bin"), Buffer.from([0, 1, 2]));

    const ran = await execOnDevice({ command: ["echo", "ok"] }, world(home));
    expect(ran).toMatchObject({ exitCode: 0, stdout: "ok\n", stderr: "", truncated: false });

    const fromFile = await execOnDevice({ command: ["cat"], stdinFrom: "~/secret.txt" }, world(home));
    expect(fromFile.exitCode).toBe(0);
    expect(JSON.stringify(fromFile)).not.toContain(SECRET);

    const fromCommand = await execOnDevice({ command: ["cat"], stdinFrom: "cat ~/secret.txt" }, world(home));
    expect(fromCommand.exitCode).toBe(0);
    expect(JSON.stringify(fromCommand)).not.toContain(SECRET);

    const found = await findOnDevice({ glob: "AuthKey_*.p8" }, world(home));
    expect(found).toEqual({ paths: [join(home, "AuthKey_TEST.p8")], truncated: false });

    const read = await readOnDevice({ path: "~/notes/config.toml" }, world(home));
    expect(read.text).toContain("name = \"test\"");
    expect(read.text).toContain("[redacted]");
    expect(read.text).not.toContain("hunter-two");
    expect(read.truncated).toBe(false);

    await expect(readOnDevice({ path: "~/blob.bin" }, world(home))).rejects.toMatchObject({ code: "invalid_params" });
    await expect(execOnDevice({ command: ["maru-missing-cmd"] }, world(home))).rejects.toMatchObject({ code: "not_found" });
  });

  it("stops a command that runs past its limit", async () => {
    const { home } = tempHome();
    await expect(execOnDevice({ command: ["sleep", "30"], timeoutSeconds: 1 }, world(home))).rejects.toThrow(
      /did not finish in 1 seconds/,
    );
  });
});
