import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseImportArgs } from "../../../cli/import.js";
import { run } from "../../../cli/run.js";
import { removeTempHomes, tempHome } from "../../../daemon/temp-home.test-util.js";
import { KEY_BYTES } from "../../../secrets/format.js";
import { CREDENTIAL_NAME, notionSecretId } from "../../../secrets/names.js";
import { openSecretStore, secretsFile } from "../../../secrets/store.js";
import { notionOrigin } from "./command.js";

const SECRET = "secret-canary-notion-7f3a";

afterEach(() => {
  removeTempHomes();
});

describe("maru import notion", () => {
  it("parses the label and refuses a secret argument", async () => {
    expect(parseImportArgs(["notion", "--label", "Example", "--dry-run"])).toEqual({
      source: "notion",
      label: "Example",
      dryRun: true,
      forget: false,
    });
    expect(parseImportArgs(["notion", "--label", "Example", "--forget"])).toMatchObject({ forget: true, dryRun: false });
    expect(() => parseImportArgs(["notion", "--dry-run", "--forget", "--label", "Example"])).toThrow(/--label/);
    expect(() => parseImportArgs(["notion"])).toThrow(/--label/);

    const { home, dataDir } = tempHome();
    const env = { MARU_HOME: dataDir, HOME: home };
    const refused = await run(["import", "notion", "--label", "Example", `--secret=${SECRET}`], { env, home });
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain("not from an argument");
    expect(refused.stderr).not.toContain(SECRET);
    expect(refused.stdout).not.toContain(SECRET);
    const token = await run(["import", "notion", "--label", "Example", "--token", SECRET], { env, home });
    expect(token.exitCode).toBe(2);
    expect(token.stderr).not.toContain(SECRET);
    const key = await run(["import", "notion", "--label", "Example", "--api-key", SECRET], { env, home });
    expect(key.stderr).not.toContain(SECRET);
    expect(parseImportArgs(["notion", "--label", "Example", "--inventory", "export.zip"])).toEqual({
      source: "notion",
      label: "Example",
      dryRun: false,
      forget: false,
      inventory: "export.zip",
    });
    expect(() => parseImportArgs(["notion", "--label", "Example", "--forget", "--inventory", "export.zip"])).toThrow(/inventory/);
    const inventory = await run(["import", "notion", "--label", "Example", "--inventory", "export.zip"], { env, home });
    expect(inventory.exitCode).toBe(2);
    expect(inventory.stderr).toContain("inventory");
    expect(inventory.stderr).not.toContain("unknown option");
  });

  it("seals a label that contains a space", async () => {
    const { home, dataDir } = tempHome();
    const creds = join(home, "credentials");
    await mkdir(dataDir, { recursive: true });
    await mkdir(creds, { recursive: true });
    await writeFile(join(creds, CREDENTIAL_NAME), randomBytes(KEY_BYTES), { mode: 0o600 });
    const store = await openSecretStore({
      filePath: secretsFile(dataDir),
      env: { CREDENTIALS_DIRECTORY: creds },
      platform: "linux",
    });
    const id = notionSecretId("My Space");
    await store.put(id, SECRET);
    expect(await store.get(id)).toBe(SECRET);
    await store.delete(id);
    expect(await store.get(id)).toBeNull();
    await store.close();
  });

  it("rejects an origin that is not http(s)", () => {
    expect(notionOrigin(undefined)).toBe("https://api.notion.com");
    expect(notionOrigin("http://127.0.0.1:9/v1")).toBe("http://127.0.0.1:9");
    expect(() => notionOrigin("ftp://example.com")).toThrow(/http\(s\)/);
    expect(() => notionOrigin("https://user:secret@example.com")).toThrow(/http\(s\)/);
  });
});
