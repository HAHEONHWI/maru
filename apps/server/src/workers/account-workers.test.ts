import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setSubscriptionSignInReader } from "../accounts/accounts.js";
import { claudeHomePath } from "../accounts/claude-homes.js";
import { callMethod } from "../cli/client.js";
import { DaemonError } from "../daemon/errors.js";
import { text } from "../db/rows.js";
import { bootTmuxWorld, closeTmuxWorlds, tmuxWindows, until, type TmuxWorld } from "./tmux-world.test-util.js";

const BARE = { title: "Fix it", kind: "local-agent", prompt: "Fix the build", bot: "bot-1", engine: "claude" } as const;

const SESSION_SCRIPT = `#!/bin/sh
prompt=""
resume=""
previous=""
for arg in "$@"; do
  [ "$previous" = "--resume" ] && resume=$arg
  previous=$arg
  prompt=$arg
done
case "$prompt" in
  *"Maru run folder: "*) ;;
  *) printf '2.1.0 (Claude Code)\\n'; exit 0 ;;
esac
config=\${CLAUDE_CONFIG_DIR:-$HOME/.claude}
slug=$(pwd -P | tr '/.' '--')
mkdir -p "$config/projects/$slug"
if [ -n "$resume" ]; then
  file="$config/projects/$slug/$resume.jsonl"
  lines=0
  [ -f "$file" ] && lines=$(wc -l < "$file" | tr -d ' ')
  printf '%s %s\\n' "$config" "$lines" >> "$HOME/resumed"
else
  file="$config/projects/$slug/session-$$.jsonl"
  printf '%s\\n' "$config" >> "$HOME/started"
fi
"$NODE_BIN" -e 'process.stdout.write(JSON.stringify({type:"user",message:{role:"user",content:process.argv[1]}})+"\\n")' "$prompt" >> "$file"
printf 'ready\\n'
while IFS= read -r line; do
  case "$line" in
    quit) exit 0 ;;
  esac
done
`;

afterEach(async () => {
  setSubscriptionSignInReader(null);
  await closeTmuxWorlds();
});

async function accountWorld(): Promise<TmuxWorld> {
  const world = await bootTmuxWorld();
  const bin = (world.runEnv["PATH"] ?? "").split(delimiter)[0] ?? "";
  writeFileSync(join(bin, "claude"), SESSION_SCRIPT.replace('"$NODE_BIN"', JSON.stringify(process.execPath)), { mode: 0o755 });
  setSubscriptionSignInReader(() => Promise.resolve(true));
  const socket = world.daemon.socketPath;
  await callMethod(socket, "account.add", { kind: "subscription", id: "claude-a", label: "Claude", engine: "claude" });
  await callMethod(socket, "account.add", { kind: "subscription", id: "claude-b", label: "Claude 2", engine: "claude" });
  return world;
}

async function refusal(attempt: () => Promise<unknown>): Promise<string> {
  try {
    await attempt();
  } catch (error) {
    if (error instanceof DaemonError) return error.code;
    throw error;
  }
  throw new Error("expected a refusal");
}

function lines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
}

function sharedFolder(world: TmuxWorld): string {
  return world.runEnv["CLAUDE_CONFIG_DIR"] ?? join(world.home, ".claude");
}

function transcriptHas(world: TmuxWorld, workerId: string, needle: string): boolean {
  const row = world.services.db.prepare("SELECT transcript_conversation_id AS id FROM workers WHERE id = ?").get(workerId);
  const conversation = row === undefined || row.id === null ? null : text(row, "id");
  if (conversation === null) return false;
  return world.services.db
    .prepare("SELECT text FROM messages WHERE conversation_id = ?")
    .all(conversation)
    .some((message) => text(message, "text").includes(needle));
}

describe("a Claude Worker on a chosen account", () => {
  it("runs in the account's folder and moves its session to another account", async () => {
    const world = await accountWorld();
    const socket = world.daemon.socketPath;
    const folderB = claudeHomePath("claude-b") ?? "";
    expect(existsSync(folderB)).toBe(true);

    const started = await callMethod(socket, "worker.start", { ...BARE, id: "wrk-acct", folder: world.work, account: "claude-b" });
    expect(started).toMatchObject({ status: "running", account: "claude-b", device: world.primary });
    await until(() => lines(join(world.home, "started")), (seen) => seen.length === 1, "the Worker to start");
    expect(lines(join(world.home, "started"))).toEqual([folderB]);
    await until(() => transcriptHas(world, "wrk-acct", "Fix the build"), Boolean, "the transcript to be followed");

    const moved = await callMethod(socket, "worker.switch", { id: "wrk-acct", key: "k-switch", account: "claude-a" });
    expect(moved).toMatchObject({ id: "wrk-acct", status: "running", account: "claude-a" });
    expect(moved.tmux).not.toBe(started.tmux);
    await until(() => lines(join(world.home, "resumed")), (seen) => seen.length === 1, "the Worker to resume");
    const [config, before] = (lines(join(world.home, "resumed"))[0] ?? "").split(" ");
    expect(config).toBe(sharedFolder(world));
    expect(Number(before)).toBeGreaterThan(0);
    expect(tmuxWindows(world.runEnv)).toEqual([moved.tmux]);
    await until(() => transcriptHas(world, "wrk-acct", "Continue the task"), Boolean, "the resumed turn in the same transcript");

    expect(await callMethod(socket, "worker.switch", { id: "wrk-acct", key: "k-switch", account: "claude-a" })).toMatchObject({
      tmux: moved.tmux,
    });
    expect(await refusal(() => callMethod(socket, "worker.switch", { id: "wrk-acct", key: "k-same", account: "claude-a" }))).toBe("conflict");
    expect(await refusal(() => callMethod(socket, "worker.switch", { id: "wrk-acct", key: "k-none", account: "claude-zz" }))).toBe("not_found");
    expect(tmuxWindows(world.runEnv)).toEqual([moved.tmux]);
  }, 60_000);

  it("refuses an account for a Worker that is not a launched Claude Code Worker", async () => {
    const world = await accountWorld();
    const socket = world.daemon.socketPath;
    expect(
      await refusal(() => callMethod(socket, "worker.start", { ...BARE, id: "wrk-codex", engine: "codex", folder: world.work, account: "claude-b" })),
    ).toBe("invalid_params");
    expect(
      await refusal(() =>
        callMethod(socket, "worker.start", { id: "wrk-cloud", title: "Cloud", kind: "cloud-agent", prompt: "Go", bot: "bot-1", account: "claude-b" }),
      ),
    ).toBe("invalid_params");
    expect(tmuxWindows(world.runEnv)).toEqual([]);
    const shared = await callMethod(socket, "worker.start", { ...BARE, id: "wrk-shared", folder: world.work });
    expect(shared.account).toBeUndefined();
    expect(await refusal(() => callMethod(socket, "worker.switch", { id: "wrk-shared", key: "k-shared", account: "claude-a" }))).toBe("conflict");
    expect(tmuxWindows(world.runEnv)).toEqual([shared.tmux]);
  }, 60_000);
});
