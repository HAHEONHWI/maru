import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { addAccount, providerAccountFor, readAccount } from "../accounts/accounts.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import type { SecretStore } from "../secrets/store.js";
import type { FetchLike } from "./types.js";
import { DEFAULT_BASE_URL } from "./index.js";

const KEY = "sk-test-canary-7f3a9c2e1b84d0aa91";
const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs) db.close();
  dbs.length = 0;
  removeTempDirs();
});

describe("chat-completions accounts", () => {
  it("loads google from the default base URL", async () => {
    const db = open();
    const secrets = memorySecrets();
    await addAccount(
      db,
      secrets,
      { kind: "api-key", id: "goog", label: "Google", provider: "google", apiKey: KEY },
      NOW,
      unusedFetch,
    );
    const loaded = await providerAccountFor(db, secrets, "goog");
    expect(loaded.provider.wire).toBe("chat-completions");
    expect(loaded.account).toEqual({
      id: "goog",
      provider: "google",
      wire: "chat-completions",
      baseUrl: DEFAULT_BASE_URL.google,
      apiKey: KEY,
    });
    expect(JSON.stringify(readAccount(db, "goog"))).not.toContain(KEY);
  });

  it("refuses an openai-compatible account with no base URL and keeps one that has one", async () => {
    const db = open();
    const secrets = memorySecrets();
    let rejected = "";
    try {
      await addAccount(
        db,
        secrets,
        { kind: "api-key", id: "compat", label: "Compat", provider: "openai-compatible", apiKey: KEY },
        NOW,
        unusedFetch,
      );
    } catch (error) {
      rejected = error instanceof Error ? error.message : "";
    }
    expect(rejected).toMatch(/base URL/);
    expect(rejected).not.toContain(KEY);
    expect(readAccount(db, "compat")).toBeNull();

    await addAccount(
      db,
      secrets,
      {
        kind: "api-key",
        id: "compat",
        label: "Compat",
        provider: "openai-compatible",
        apiKey: KEY,
        baseUrl: "https://llm.example.com/v1",
      },
      NOW,
      unusedFetch,
    );
    const loaded = await providerAccountFor(db, secrets, "compat");
    expect(loaded.account).toMatchObject({
      provider: "openai-compatible",
      wire: "chat-completions",
      baseUrl: "https://llm.example.com/v1",
    });
  });
});

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  return db;
}

function memorySecrets(): SecretStore {
  const saved = new Map<string, string>();
  return {
    filePath: "memory",
    source: () => "unlock",
    locked: () => false,
    reason: () => "",
    put: (id, value) => {
      saved.set(id, value);
      return Promise.resolve();
    },
    get: (id) => Promise.resolve(saved.get(id) ?? null),
    delete: (id) => {
      saved.delete(id);
      return Promise.resolve();
    },
    ids: () => Promise.resolve([...saved.keys()]),
    unlock: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}

const unusedFetch: FetchLike = () => Promise.reject(new Error("fetch was not used"));
