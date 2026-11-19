/**
 * The `agent` wire. Claude Code keeps the sign-in. This process holds no token.
 */
import { chmod, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { ModelInfo } from "@chaeyn/maru-protocol";
import { CLAUDE_ADAPTER_PACKAGE, CLAUDE_ADAPTER_VERSION, CLAUDE_ENGINE, CLAUDE_IDLE_MS } from "../../engines/index.js";
import { DIRECTORY_MODE } from "../../daemon/paths.js";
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
import { classifyAgent } from "./classify.js";
import { AgentError, STEP_LIMIT_FAILURE } from "./error.js";
import { listAgentModels, runAgentSession, type AgentSession } from "./pool.js";

export { classifyAgent };
export { closeAgentProcesses, permissionChoice } from "./pool.js";

export type AgentProviderOptions = {
  readonly command?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly idleMs?: number;
};

export function createAgentProvider(options: AgentProviderOptions = {}): Provider {
  const command = options.command ?? ["npx", "--yes", `${CLAUDE_ADAPTER_PACKAGE}@${CLAUDE_ADAPTER_VERSION}`];
  const env = { ...CLAUDE_ENGINE.env, ...options.env };
  const idleMs = options.idleMs ?? CLAUDE_IDLE_MS;
  return {
    wire: "agent",
    classify: classifyAgent,
    models(account: ProviderAccount): Promise<ModelCatalog> {
      const agent = requireAgent(account);
      return listAgentModels({ accountId: agent.id, command, env, cwd: tmpdir(), idleMs }).then((names) => ({
        models: names.map((id) => modelInfo(id)),
        builtIn: false,
      }));
    },
    stream(request: ModelRequest, account: ProviderAccount, callOptions?: ProviderCallOptions): AsyncIterable<ModelEvent> {
      return streamAgent(request, requireAgent(account), callOptions, { command, env, idleMs });
    },
  };
}

export const agentProvider = createAgentProvider();

function requireAgent(account: ProviderAccount): AgentAccount {
  if (account.wire !== "agent") throw new AgentError("this account is not on the agent wire", null, null);
  return account;
}

function modelInfo(id: string): ModelInfo {
  return { id, label: id, efforts: [], contextWindow: null, images: false };
}

async function* streamAgent(
  request: ModelRequest,
  account: AgentAccount,
  callOptions: ProviderCallOptions | undefined,
  provider: { readonly command: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly idleMs: number },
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
    command: provider.command,
    env: provider.env,
    cwd,
    idleMs: provider.idleMs,
    request,
    ...(signal === undefined ? {} : { signal }),
    ...(callOptions?.runTool === undefined ? {} : { runTool: callOptions.runTool }),
    onActivity: () => {
      queue.push({ type: "usage", input: 0, output: 0 });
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
      if (result.text.length > 0) queue.push({ type: "text", text: result.text });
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
