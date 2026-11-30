import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setSubscriptionSignInReader } from "./accounts.js";
import { callMethod, requestDaemon } from "../cli/client.js";
import { run } from "../cli/run.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { newKey, pairOver, TestClient } from "../protocol/test-client.test-util.js";
import type { FetchLike } from "../providers/index.js";

function httpUrl(input: Parameters<FetchLike>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const CANARY = "sk-test-canary-7f3a9c2e1b84d0aa91";
const OTHER = "sk-test-other-0000000000000000";
const PASSPHRASE = "passphrase-canary-9c2e-bb17";

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
  setSubscriptionSignInReader(null);
  for (const client of clients.splice(0)) client.close();
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

type Mode = "ok" | "overload" | "auth";

function installFetch(): { fetch: FetchLike; urls: string[]; set(next: Mode): void } {
  const urls: string[] = [];
  let mode: Mode = "ok";
  const fetch: FetchLike = (input, init) => {
    urls.push(httpUrl(input));
    const headers = new Headers(init?.headers);
    const credential = headers.get("x-api-key") ?? headers.get("authorization") ?? "";
    if (credential !== CANARY && credential !== `Bearer ${CANARY}`) {
      return Promise.resolve(new Response(JSON.stringify({ error: { type: "authentication_error", message: "missing credential" } }), { status: 401 }));
    }
    if (mode === "auth") {
      return Promise.resolve(new Response(
        JSON.stringify({ type: "error", error: { type: "authentication_error", message: `rejected ${CANARY}` } }),
        { status: 401, headers: { "x-api-key": CANARY } },
      ));
    }
    if (mode === "overload") {
      return Promise.resolve(new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ data: [{ id: "claude-synthetic", display_name: "Claude Synthetic" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
  };
  return {
    urls,
    fetch,
    set(next: Mode) {
      mode = next;
    },
  };
}

async function treeBytes(dir: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const target = join(dir, entry.name);
    if (entry.isDirectory()) chunks.push(await treeBytes(target));
    else if (entry.isFile()) chunks.push(await readFile(target));
  }
  return Buffer.concat(chunks);
}

describe("maru account", () => {
  it("stores a key, tests it, and never returns or logs it", async () => {
    const { home, dataDir } = tempHome();
    const env = { MARU_HOME: dataDir };
    const lines: string[] = [];
    const installed = installFetch();
    const setMode = (next: Mode): void => {
      installed.set(next);
    };
    const daemon = await startDaemon({
      dataDir,
      home,
      port: 0,
      env: {},
      platform: "linux",
      fetch: installed.fetch,
      stderr: (line) => {
        lines.push(line);
      },
    });
    running.push(daemon);
    const options = { env, home, stdinText: CANARY };

    const locked = await run(["account", "add", "work", "--provider", "anthropic", "--label", "Work"], options);
    expect(locked.exitCode).toBe(1);
    expect(locked.stderr).toMatch(/no sealing key/);
    expect(locked.stdout).not.toContain(CANARY);
    expect(locked.stderr).not.toContain(CANARY);

    const google = await callMethod(daemon.socketPath, "account.add", {
      kind: "api-key",
      id: "goog",
      label: "Google",
      provider: "google",
      apiKey: CANARY,
    }).then(
      () => "stored",
      (error: unknown) => (error instanceof Error ? error.message : "failed"),
    );
    expect(google).toMatch(/no sealing key/);
    expect(google).not.toContain(CANARY);

    setSubscriptionSignInReader(() => Promise.resolve(false));
    const subscription = await callMethod(daemon.socketPath, "account.add", {
      kind: "subscription",
      id: "sub",
      label: "Sub",
      engine: "claude",
    });
    expect(subscription).toMatchObject({ kind: "subscription", engine: "claude", status: "signed-out" });
    setSubscriptionSignInReader(null);

    const unlocked = await run(["unlock"], { env, home, stdinText: PASSPHRASE });
    expect(unlocked.exitCode).toBe(0);

    const added = await run(["account", "add", "work", "--provider", "anthropic", "--label", "Work"], options);
    expect(added.exitCode).toBe(0);
    expect(added.stdout).toBe("added work (anthropic)\n");
    expect(added.stdout).not.toContain(CANARY);
    expect(await daemon.secrets.get("work")).toBe(CANARY);
    expect(await daemon.secrets.get("sub")).toBeNull();

    const remote = await run(
      ["account", "add", "remote", "--provider", "openai", "--label", "Remote", "--base-url", "https://example.test/v1"],
      options,
    );
    expect(remote.exitCode).toBe(0);
    expect(remote.stdout).toBe("added remote (openai)\n");

    const listed = await run(["account", "ls"], { env, home });
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain("work  api-key  anthropic  Work  unknown");
    expect(listed.stdout).toContain("remote  api-key  openai  https://example.test/v1  Remote  unknown");
    expect(listed.stdout).not.toContain(CANARY);

    const resent = await callMethod(daemon.socketPath, "account.add", {
      kind: "api-key",
      id: "work",
      label: "Replaced",
      provider: "anthropic",
      apiKey: OTHER,
    });
    expect(resent.id).toBe("work");
    expect(resent.kind === "api-key" ? resent.label : "").toBe("Work");
    expect(await daemon.secrets.get("work")).toBe(CANARY);

    setMode("overload");
    const overloaded = await run(["account", "test", "work"], { env, home });
    expect(overloaded.exitCode).toBe(1);
    expect(overloaded.stdout).toBe("failed: Overloaded\n");
    const afterOverload = await callMethod(daemon.socketPath, "account.list", {});
    const work = afterOverload.accounts.find((item) => item.id === "work");
    expect(work).toMatchObject({ status: "unknown", error: "Overloaded" });

    setMode("ok");
    const ok = await run(["account", "test", "work"], { env, home });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toBe("ok\n");
    const openai = await run(["account", "test", "remote"], { env, home });
    expect(openai.exitCode).toBe(0);
    expect(installed.urls.some((url) => url === "https://example.test/v1/models")).toBe(true);

    setMode("overload");
    const again = await run(["account", "test", "work"], { env, home });
    expect(again.exitCode).toBe(1);
    const kept = (await callMethod(daemon.socketPath, "account.list", {})).accounts.find((item) => item.id === "work");
    expect(kept).toMatchObject({ status: "ok", error: "Overloaded" });

    setMode("auth");
    const rejected = await run(["account", "test", "work"], { env, home });
    expect(rejected.exitCode).toBe(1);
    expect(rejected.stdout).not.toContain(CANARY);
    const unusable = (await callMethod(daemon.socketPath, "account.list", {})).accounts.find((item) => item.id === "work");
    expect(unusable).toMatchObject({ status: "unusable" });
    expect(unusable && "error" in unusable ? unusable.error : "").not.toContain(CANARY);

    const raw = await requestDaemon(daemon.socketPath, "/rpc", { id: 1, method: "account.list", params: {} });
    const rendered = JSON.stringify(raw.body);
    expect(rendered).not.toContain(CANARY);
    expect(rendered).not.toContain(OTHER);
    expect(rendered).not.toContain(PASSPHRASE);
    expect(rendered).not.toContain("apiKey");

    const log = await readFile(join(dataDir, "logs", "daemon.log"), "utf8");
    const tree = `${lines.join("\n")}\n${log}\n${(await treeBytes(dataDir)).toString("latin1")}\n${listed.stdout}\n${rejected.stdout}`;
    expect(tree).not.toContain(CANARY);
    expect(tree).not.toContain(OTHER);
    expect(tree).not.toContain(PASSPHRASE);

    const removed = await run(["account", "rm", "work"], { env, home });
    expect(removed.exitCode).toBe(0);
    expect(removed.stdout).toBe("removed work\n");
    const removedAgain = await run(["account", "rm", "work"], { env, home });
    expect(removedAgain.exitCode).toBe(0);
    expect(await daemon.secrets.get("work")).toBeNull();
    const remaining = await run(["account", "ls"], { env, home });
    expect(remaining.stdout).not.toContain("work  ");
    expect(remaining.stdout).toContain("remote  ");
  });

  it("sends one account upsert and one delete to a connected client", async () => {
    const { home, dataDir } = tempHome();
    const env = { MARU_HOME: dataDir };
    const fetch: FetchLike = () =>
      Promise.resolve(new Response(JSON.stringify({ data: [{ id: "claude-synthetic" }] }), { status: 200 }));
    const daemon = await startDaemon({ dataDir, home, port: 0, env: {}, platform: "linux", fetch, stderr: () => undefined });
    running.push(daemon);
    const cli = (argv: string[], stdinText?: string) => run(argv, { env, home, ...(stdinText === undefined ? {} : { stdinText }) });

    const key = newKey();
    const paired = await cli(["device", "pair", "Test laptop"]);
    expect(paired.exitCode).toBe(0);
    const code = /^code: (\S+)$/m.exec(paired.stdout)?.[1];
    if (code === undefined) throw new Error("no pairing code");
    const response = await pairOver(daemon.port, code, key);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { device: string };
    const client = await TestClient.connect(daemon.port);
    clients.push(client);
    const hello = await client.hello(body.device, key, null);
    expect(hello.ok).toBe(true);

    expect((await cli(["unlock"], PASSPHRASE)).exitCode).toBe(0);
    expect((await cli(["account", "add", "work", "--provider", "anthropic", "--label", "Work"], CANARY)).exitCode).toBe(0);
    const upsert = await client.waitFor((event) => event.event === "account");
    expect(upsert.data).toMatchObject({
      change: "upsert",
      account: { id: "work", kind: "api-key", provider: "anthropic", status: "unknown", error: null },
    });
    expect(JSON.stringify(upsert)).not.toContain(CANARY);

    await callMethod(daemon.socketPath, "account.add", {
      kind: "api-key",
      id: "work",
      label: "Work",
      provider: "anthropic",
      apiKey: CANARY,
    });
    expect(client.events.filter((event) => event.event === "account")).toHaveLength(1);

    expect((await cli(["account", "rm", "work"])).exitCode).toBe(0);
    const deleted = await client.waitFor((event) => event.event === "account" && event.data.change === "delete");
    expect(deleted.data).toEqual({ change: "delete", id: "work" });
    expect(client.events.filter((event) => event.event === "account")).toHaveLength(2);
  });
});

describe("account.rename", () => {
  it("changes the label of an account and refuses an unknown one", async () => {
    setSubscriptionSignInReader(() => Promise.resolve(false));
    const { home, dataDir } = tempHome();
    const env = { MARU_HOME: dataDir };
    const daemon = await startDaemon({ dataDir, home, port: 0, env: {}, platform: "linux", stderr: () => undefined });
    running.push(daemon);
    const cli = (argv: string[]) => run(argv, { env, home });

    expect((await cli(["account", "add", "plan", "--engine", "claude", "--label", "Claude"])).exitCode).toBe(0);
    const renamed = await cli(["account", "rename", "plan", "  Work plan  "]);
    expect(renamed).toMatchObject({ exitCode: 0, stdout: "renamed plan to Work plan\n" });
    const listed = await callMethod(daemon.socketPath, "account.list", {});
    expect(listed.accounts.find((account) => account.id === "plan")).toMatchObject({ label: "Work plan" });

    await expect(
      callMethod(daemon.socketPath, "account.rename", { id: "missing", key: "rename-missing", label: "Nope" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
