import { chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { ModelInfo } from "@chaeyn/maru-protocol";
import { CLAUDE_ENGINE, CLAUDE_IDLE_MS, readClaudeSignIn } from "../../engines/index.js";
import { claudeAccountEnv } from "../../accounts/claude-homes.js";
import { DIRECTORY_MODE } from "../../daemon/paths.js";
import { decorateModel } from "../../models/catalog.js";
import {
  Cancelled,
  type AgentAccount,
  type ModelCatalog,
  type ModelEvent,
  type ModelRequest,
  type Provider,
  type ProviderAccount,
  type ProviderCallOptions,
  type Stop,
} from "../types.js";
import { claudeAdapterCommand } from "./adapter.js";
import { classifyAgent } from "./classify.js";
import { AgentError, STEP_LIMIT_FAILURE } from "./error.js";
import { LIVE_IDLE_MS, MAX_LIVE, listAgentModels, readAgentSignIn, runAgentSession, type AgentSession } from "./pool.js";

export { classifyAgent };
export { closeAgentConversations, closeAgentProcess, closeAgentProcesses, permissionChoice, setAgentLog } from "./pool.js";

export type AgentProviderOptions = {
  readonly command?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly idleMs?: number;
  readonly liveIdleMs?: number;
  readonly maxLive?: number;
};

type AgentRuntime = {
  readonly command: readonly string[] | undefined;
  readonly env: Readonly<Record<string, string>>;
  readonly idleMs: number;
  readonly liveIdleMs: number;
  readonly maxLive: number;
};

export const MAX_LIVE_ENV = "MARU_CLAUDE_MAX_PROCESSES";

export function maxLiveFrom(env: NodeJS.ProcessEnv): number {
  const raw = env[MAX_LIVE_ENV];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return MAX_LIVE;
  const parsed = Number(raw.trim());
  return parsed >= 1 ? parsed : MAX_LIVE;
}

let runtimeOverride: AgentProviderOptions | null = null;

export function setAgentRuntime(next: AgentProviderOptions | null): void {
  runtimeOverride = next;
}

export function createAgentProvider(options: AgentProviderOptions = {}): Provider {
  return {
    wire: "agent",
    classify: classifyAgent,
    models(account: ProviderAccount): Promise<ModelCatalog> {
      const agent = requireAgent(account);
      const runtime = resolveRuntime(options);
      return runtimeCommand(runtime).then((command) => listAgentModels({ accountId: agent.id, command, env: accountEnv(runtime, agent.id), cwd: tmpdir(), idleMs: runtime.idleMs })).then((names) => ({
        models: names.map((id) => modelInfo(id)),
        builtIn: false,
      }));
    },
    stream(request: ModelRequest, account: ProviderAccount, callOptions?: ProviderCallOptions): AsyncIterable<ModelEvent> {
      return streamAgent(request, requireAgent(account), callOptions, resolveRuntime(options));
    },
  };
}

export async function subscriptionSignIn(accountId: string): Promise<boolean> {
  const runtime = resolveRuntime({});
  const raw = await readAgentSignIn({
    accountId,
    command: await runtimeCommand(runtime),
    env: accountEnv(runtime, accountId),
    cwd: tmpdir(),
    idleMs: runtime.idleMs,
  });
  return readClaudeSignIn(raw).signedIn;
}

function resolveRuntime(options: AgentProviderOptions): AgentRuntime {
  const picked = options.command !== undefined ? options : runtimeOverride ?? {};
  return {
    command: picked.command,
    env: { ...CLAUDE_ENGINE.env, ...picked.env },
    idleMs: picked.idleMs ?? CLAUDE_IDLE_MS,
    liveIdleMs: picked.liveIdleMs ?? LIVE_IDLE_MS,
    maxLive: picked.maxLive ?? maxLiveFrom(process.env),
  };
}

function runtimeCommand(runtime: AgentRuntime): Promise<readonly string[]> {
  return runtime.command !== undefined ? Promise.resolve(runtime.command) : claudeAdapterCommand();
}

function accountEnv(runtime: AgentRuntime, accountId: string): Readonly<Record<string, string>> {
  return { ...runtime.env, ...claudeAccountEnv(accountId) };
}

export const agentProvider = createAgentProvider();

function requireAgent(account: ProviderAccount): AgentAccount {
  if (account.wire !== "agent") throw new AgentError("this account is not on the agent wire", null, null);
  return account;
}

function modelInfo(id: string): ModelInfo {
  return decorateModel({ id, label: id, efforts: [], contextWindow: null });
}

async function* streamAgent(
  request: ModelRequest,
  account: AgentAccount,
  callOptions: ProviderCallOptions | undefined,
  provider: AgentRuntime,
): AsyncGenerator<ModelEvent> {
  const cwd = callOptions?.cwd ?? tmpdir();
  if (callOptions?.cwd !== undefined) {
    await mkdir(callOptions.cwd, { recursive: true, mode: DIRECTORY_MODE });
    await chmod(callOptions.cwd, DIRECTORY_MODE);
  }
  const queue: ModelEvent[] = [];
  let wake: (() => void) | undefined;
  let failure: unknown;
  let finished = false;
  const ended = (): boolean => finished;
  const signal = request.signal;
  const poke = (): void => {
    const resolve = wake;
    wake = undefined;
    if (resolve !== undefined) resolve();
  };
  const task = runAgentSession({
    accountId: account.id,
    command: await runtimeCommand(provider),
    env: accountEnv(provider, account.id),
    cwd,
    idleMs: provider.idleMs,
    liveIdleMs: provider.liveIdleMs,
    maxLive: provider.maxLive,
    request,
    ...(callOptions?.conversation === undefined ? {} : { conversation: callOptions.conversation }),
    ...(signal === undefined ? {} : { signal }),
    ...(callOptions?.runTool === undefined ? {} : { runTool: callOptions.runTool }),
    ...(callOptions?.onUsage === undefined ? {} : { onUsage: callOptions.onUsage }),
    onActivity: () => {
      queue.push({ type: "usage", input: 0, output: 0 });
      poke();
    },
    onText: (piece) => {
      queue.push({ type: "text", text: piece });
      poke();
    },
    onTextTaken: () => {
      queue.push({ type: "text_taken" });
      poke();
    },
  } satisfies AgentSession).then(
    (result) => {
      if (signal?.aborted === true) {
        finished = true;
        poke();
        return;
      }
      if (result.limited && (result.stopReason === "cancelled" || result.stopReason === "canceled")) {
        failure = new AgentError(STEP_LIMIT_FAILURE, null, null);
        finished = true;
        poke();
        return;
      }
      if (result.stopReason === "cancelled" || result.stopReason === "canceled") {
        failure = new Cancelled();
        finished = true;
        poke();
        return;
      }
      if (result.usage !== null) queue.push({ type: "usage", input: result.usage.input, output: result.usage.output });
      queue.push({
        type: "done",
        stop: stopOf(result.stopReason),
        rawStop: result.stopReason,
        refusal: result.stopReason === "refusal" ? result.text : "",
        output: [],
        error: undefined,
      });
      finished = true;
      poke();
    },
    (error: unknown) => {
      failure = error;
      finished = true;
      poke();
    },
  );
  try {
    for (;;) {
      if (queue.length === 0) {
        if (ended()) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        continue;
      }
      const event = queue.shift();
      if (event !== undefined) yield event;
    }
  } finally {
    await task;
  }
  if (signal?.aborted === true) return;
  if (failure instanceof Error) throw failure;
  if (failure !== undefined) throw new AgentError("the agent request failed", null, null);
}

function stopOf(reason: string): Stop {
  if (reason === "end_turn" || reason === "end" || reason === "stop") return "end";
  if (reason === "refusal") return "refusal";
  if (reason === "max_tokens" || reason === "max_output_tokens") return "max_tokens";
  return "end";
}
