import type { ModelInfo } from "@chaeyn/maru-protocol";
import type { ModelEvent, Stop, ToolCall, Wire } from "./reduce.js";

export type { ModelEvent, Stop, ToolCall, Wire };

/**
 * An API-key account as the adapter sees it. This is not the protocol
 * account: the key is in memory for this call and is never stored on the
 * protocol row. Task 1.3 loads it with `providerAccountFor` and then calls
 * `provider.stream`.
 */
/** An API key or a ChatGPT plan token. The key stays in memory for one call. */
export type HttpAccount = {
  readonly id: string;
  readonly provider: "anthropic" | "openai" | "google" | "xai" | "openrouter" | "openai-compatible";
  readonly wire: "messages" | "responses" | "chat-completions";
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly plan?: true;
};

/**
 * A Claude subscription. The server holds no token. Claude Code keeps the
 * sign-in, and this wire drives that CLI (spec 0027 §2.2).
 */
export type AgentAccount = {
  readonly id: string;
  readonly provider: "claude";
  readonly wire: "agent";
};

export type ProviderAccount = HttpAccount | AgentAccount;

export function isHttpAccount(account: ProviderAccount): account is HttpAccount {
  return account.wire !== "agent";
}

export type ModelCatalog = {
  readonly models: readonly ModelInfo[];
  readonly builtIn: boolean;
};

export type ModelTool = {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
};

export type ModelContent =
  | {
      readonly role: "user";
      readonly text: string;
      /** Present only when this turn carries image bytes. Base64, no `data:` prefix. */
      readonly images?: readonly { readonly mediaType: string; readonly data: string }[];
      readonly files?: readonly { readonly name: string; readonly type: string; readonly size: number; readonly path: string }[];
    }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly toolCalls?: readonly ToolCall[];
      /**
       * `responses` only. Pass `done.output` from the step that produced
       * `toolCalls`. Those items are sent back as input (`store: false`),
       * including reasoning items. When this is set, the adapter does not
       * rebuild the assistant turn.
       */
      readonly output?: readonly unknown[];
    }
  | { readonly role: "tool"; readonly callId: string; readonly text: string };

/** One model call. The turn engine builds this from stored messages. */
export type ModelRequest = {
  readonly model: string;
  readonly system?: string;
  readonly messages: readonly ModelContent[];
  readonly tools?: readonly ModelTool[];
  /** Defaults to 4096. Anthropic requires a max, so the request always sends one. */
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
};

export type FetchLike = typeof fetch;

/** One tool call the Claude CLI made through Maru's MCP server. */
export type AgentToolCall = {
  readonly name: string;
  readonly arguments: unknown;
  readonly callId: string;
  readonly narration: string;
};

export type AgentToolResult = {
  readonly text: string;
  readonly isError: boolean;
};

export type ProviderCallOptions = {
  readonly fetch?: FetchLike;
  /**
   * `agent` wire only. The loop stores the step and runs it. The CLI is
   * blocked on the MCP response, so this cannot wait until `stream` returns.
   */
  readonly runTool?: (call: AgentToolCall) => Promise<AgentToolResult>;
  /** Working folder for an `agent` session. One folder per bot. */
  readonly cwd?: string;
};

/**
 * What the loop does with a failure. Task 1.6 follows `action` and does not
 * re-read the provider's body.
 *
 * - `retry`: same chain entry, with `retryAfterSeconds` when the provider gave one
 * - `skip`: next entry; the account is unusable until it is fixed or the reset time
 * - `compact`: summarize once and retry the same entry
 * - `stop`: the turn ends as `error` (or `stopped` when `failure` is `cancelled`)
 */
export type FailureAction = "retry" | "skip" | "compact" | "stop";

export type Failure =
  | "rate_limit"
  | "overload"
  | "network"
  | "auth"
  | "quota"
  | "model_not_found"
  | "context_too_long"
  | "refusal"
  | "invalid_request"
  | "cancelled";

export type FailureClass = {
  readonly failure: Failure;
  readonly action: FailureAction;
  readonly retryAfterSeconds: number | null;
  /** Safe to show and to store. A key has been removed. */
  readonly message: string;
  readonly skip?: "ten-minutes" | "until-fixed" | "none";
};

/**
 * The caller aborted the request (`conversation.stop`). The turn engine ends
 * the turn as `stopped` and does not call `classify`.
 */
export class Cancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "Cancelled";
  }
}

/** An HTTP failure or a malformed provider response. Pass it to `classify`. */
export class ProviderError extends Error {
  readonly wire: Wire;
  readonly status: number | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;

  constructor(
    wire: Wire,
    message: string,
    status: number | undefined,
    headers: Readonly<Record<string, string>>,
    body: unknown,
  ) {
    super(message);
    this.name = "ProviderError";
    this.wire = wire;
    this.status = status;
    this.headers = headers;
    this.body = body;
  }
}

/**
 * One wire format (spec 0027 §2.2). Task 1.3's turn engine depends on this
 * and not on Anthropic's or OpenAI's event names.
 *
 * `stream` yields `text`, `tool_call`, `usage`, and one `done`. Text before
 * a tool call is narration for that step, not the turn's reply. A stream
 * that ends without `done` was cut off: discard the partial text and treat
 * it as `network`. `done.stop` of `refusal`, `content_filter`, or
 * `context_window`, and `done.stop === "error"`, are failures: pass the
 * `done` event to `classify`. Stops `end`, `tool_use`, and `max_tokens`
 * are not failures.
 *
 * `models` is the provider's list endpoint. It does not report effort levels
 * or context size; those stay empty for task 1.2 to fill from a built-in table.
 * `images` is true because these list endpoints do not say, and the HTTP wires
 * accept images. Task 1.2 should replace that before image input is sent.
 */
export interface Provider {
  readonly wire: "messages" | "responses" | "chat-completions" | "agent";
  models(account: ProviderAccount, options?: ProviderCallOptions): Promise<ModelCatalog>;
  stream(request: ModelRequest, account: ProviderAccount, options?: ProviderCallOptions): AsyncIterable<ModelEvent>;
  classify(error: unknown): FailureClass;
}
