import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { openDatabase } from "../db/database.js";
import type { ModelEvent, ModelRequest, Provider, ProviderAccount } from "../providers/index.js";
import { settleSoulWork } from "./soul-fast.js";

const running: RunningDaemon[] = [];
const extra: DatabaseSync[] = [];

afterEach(async () => {
  for (const db of extra.splice(0)) db.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("SOUL draft on bot.create", () => {
  it("drafts the SOUL when instructions are given and stays quiet when they are not", async () => {
    const requests: ModelRequest[] = [];
    const provider: Provider = {
      wire: "messages",
      models: () => Promise.resolve({ models: [], builtIn: false }),
      stream(request) {
        requests.push(request);
        const answer = JSON.stringify({ proposals: [{ section: "role", text: "Reviews pull requests." }] });
        const events: ModelEvent[] = [
          { type: "text", text: answer },
          { type: "done", stop: "end", rawStop: "end", refusal: "", output: [], error: undefined },
        ];
        return (async function* () {
          await Promise.resolve();
          yield* events;
        })();
      },
      classify: () => ({ failure: "invalid_request", action: "stop", retryAfterSeconds: null, message: "failed" }),
    };
    const account: ProviderAccount = { id: "acct-1", provider: "anthropic", wire: "messages", baseUrl: "https://example.test/v1", apiKey: "test-not-a-key" };
    const { home, dataDir } = tempHome();
    const daemon = await startDaemon({
      dataDir,
      home,
      port: 0,
      platform: "linux",
      stderr: () => undefined,
      loadProvider: () => Promise.resolve({ provider, account }),
    });
    running.push(daemon);
    const db = openDatabase(join(dataDir, DATABASE_FILENAME));
    extra.push(db);
    db.prepare(
      `INSERT INTO accounts (
        id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
      ) VALUES ('acct-1', 'anthropic', 'api-key', 'Work', NULL, 'unknown', NULL, 'stale', NULL, NULL)`,
    ).run();
    await callMethod(daemon.socketPath, "settings.update", {
      key: "k-fast",
      task: { tier: "fast", model: { account: "acct-1", model: "fast-model" } },
    });

    await callMethod(daemon.socketPath, "bot.create", { id: "plain", name: "Plain", chain: [{ account: "acct-1", model: "chat-model" }] });
    await settleSoulWork();
    expect(requests).toHaveLength(0);

    await callMethod(daemon.socketPath, "bot.create", {
      id: "lead",
      name: "Lead",
      chain: [{ account: "acct-1", model: "chat-model" }],
      instructions: "Review pull requests.",
    });
    await settleSoulWork();
    expect(requests.map((request) => request.model)).toEqual(["fast-model"]);
    const soul = await callMethod(daemon.socketPath, "bot.soul.get", { id: "lead" });
    expect(soul.sections.role).toBe("Reviews pull requests.");
  });
});
