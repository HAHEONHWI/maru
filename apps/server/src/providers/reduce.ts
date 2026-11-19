import type { SseFrame } from "./sse.js";

export type Wire = "messages" | "responses" | "chat-completions";

export type ToolCall = {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
  /** Fields the provider put on the call that the next request must echo (Gemini's thought signature). */
  readonly extra?: Readonly<Record<string, unknown>>;
};

/** Why the model stopped, in the loop's terms. `undefined` on a `Turn` means the stream was cut. */
export type Stop = "end" | "tool_use" | "max_tokens" | "refusal" | "context_window" | "content_filter" | "error";

export type Turn = {
  text: string;
  refusal: string;
  toolCalls: ToolCall[];
  stop: Stop | undefined;
  /** The provider's own stop value, kept for the findings. */
  rawStop: string | undefined;
  usage: { input: number; output: number } | undefined;
  error: { type: string; message: string } | undefined;
  /** `responses` only: every finished output item, which the next request sends back as input. */
  output: unknown[];
};

/**
 * What `stream` yields. Text and tool calls arrive as the provider sends them.
 * `done` is yielded once, after the wire says the turn finished. A stream that
 * ends with no `done` was cut off.
 */
export type ModelEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_call"; readonly call: ToolCall }
  | { readonly type: "usage"; readonly input: number; readonly output: number }
  | {
      readonly type: "done";
      readonly stop: Stop;
      readonly rawStop: string | undefined;
      readonly refusal: string;
      readonly output: readonly unknown[];
      readonly error: { readonly type: string; readonly message: string } | undefined;
    };

/** The six failures `classify` must tell apart (spec 0027 §2.2), plus the two it must not confuse with them. */
export type FailureCase =
  | "rate_limit"
  | "overload"
  | "auth"
  | "quota"
  | "context_too_long"
  | "refusal"
  | "model_not_found"
  | "invalid_request";

export type ErrorSignal = {
  status: number;
  type: string | undefined;
  code: string | undefined;
  message: string | undefined;
  retryAfterSeconds: number | undefined;
};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);
const obj = (value: unknown): Json => (isObject(value) ? value : {});

function emptyTurn(): Turn {
  return { text: "", refusal: "", toolCalls: [], stop: undefined, rawStop: undefined, usage: undefined, error: undefined, output: [] };
}

function errorOf(value: unknown): Turn["error"] {
  const error = obj(value);
  const code = error["code"];
  return {
    type:
      str(obj(error["metadata"])["error_type"]) ??
      str(error["type"]) ??
      (typeof code === "string" || typeof code === "number" ? String(code) : "unknown"),
    message: str(error["message"]) ?? "",
  };
}

function doneEvent(turn: Turn): ModelEvent[] {
  if (turn.stop === undefined) return [];
  const error = turn.error;
  return [
    {
      type: "done",
      stop: turn.stop,
      rawStop: turn.rawStop,
      refusal: turn.refusal,
      output: [...turn.output],
      error: error === undefined ? undefined : { type: error.type, message: error.message },
    },
  ];
}

const MESSAGES_STOP: Record<string, Stop> = {
  end_turn: "end",
  stop_sequence: "end",
  pause_turn: "end",
  tool_use: "tool_use",
  max_tokens: "max_tokens",
  refusal: "refusal",
  model_context_window_exceeded: "context_window",
};

class MessagesReduce {
  readonly turn = emptyTurn();
  readonly #blocks = new Map<number, { type: string; id: string; name: string; json: string }>();

  push(frame: SseFrame): ModelEvent[] {
    const emitted: ModelEvent[] = [];
    const event = obj(JSON.parse(frame.data));
    switch (event["type"]) {
      case "message_start": {
        const usage = obj(obj(event["message"])["usage"]);
        this.turn.usage = { input: num(usage["input_tokens"]) ?? 0, output: num(usage["output_tokens"]) ?? 0 };
        emitted.push({ type: "usage", input: this.turn.usage.input, output: this.turn.usage.output });
        break;
      }
      case "content_block_start": {
        const block = obj(event["content_block"]);
        this.#blocks.set(num(event["index"]) ?? -1, {
          type: str(block["type"]) ?? "",
          id: str(block["id"]) ?? "",
          name: str(block["name"]) ?? "",
          json: "",
        });
        break;
      }
      case "content_block_delta": {
        const delta = obj(event["delta"]);
        const block = this.#blocks.get(num(event["index"]) ?? -1);
        if (delta["type"] === "text_delta") {
          const text = str(delta["text"]) ?? "";
          this.turn.text += text;
          if (text.length > 0) emitted.push({ type: "text", text });
        } else if (delta["type"] === "input_json_delta" && block) {
          block.json += str(delta["partial_json"]) ?? "";
        }
        break;
      }
      case "content_block_stop": {
        const block = this.#blocks.get(num(event["index"]) ?? -1);
        if (block?.type === "tool_use") {
          const call: ToolCall = { id: block.id, name: block.name, arguments: block.json || "{}" };
          this.turn.toolCalls.push(call);
          emitted.push({ type: "tool_call", call });
        }
        break;
      }
      case "message_delta": {
        this.turn.rawStop = str(obj(event["delta"])["stop_reason"]);
        const output = num(obj(event["usage"])["output_tokens"]);
        if (this.turn.usage && output !== undefined) {
          this.turn.usage.output = output;
          emitted.push({ type: "usage", input: this.turn.usage.input, output });
        }
        break;
      }
      case "message_stop":
        this.turn.stop = MESSAGES_STOP[this.turn.rawStop ?? ""] ?? "end";
        break;
      case "error":
        this.turn.error = errorOf(event["error"]);
        this.turn.stop = "error";
        break;
      default:
        break;
    }
    return emitted;
  }

  end(): ModelEvent[] {
    return doneEvent(this.turn);
  }
}

class ResponsesReduce {
  readonly turn = emptyTurn();

  push(frame: SseFrame): ModelEvent[] {
    const emitted: ModelEvent[] = [];
    const event = obj(JSON.parse(frame.data));
    switch (event["type"]) {
      case "response.output_text.delta": {
        const text = str(event["delta"]) ?? "";
        this.turn.text += text;
        if (text.length > 0) emitted.push({ type: "text", text });
        break;
      }
      case "response.refusal.delta":
        this.turn.refusal += str(event["delta"]) ?? "";
        break;
      case "response.output_item.done": {
        const item = obj(event["item"]);
        this.turn.output.push(item);
        if (item["type"] === "function_call") {
          const call: ToolCall = {
            id: str(item["call_id"]) ?? "",
            name: str(item["name"]) ?? "",
            arguments: str(item["arguments"]) ?? "{}",
          };
          this.turn.toolCalls.push(call);
          emitted.push({ type: "tool_call", call });
        }
        break;
      }
      case "response.completed":
      case "response.incomplete":
      case "response.failed": {
        const response = obj(event["response"]);
        const usage = obj(response["usage"]);
        if (isObject(response["usage"])) {
          this.turn.usage = { input: num(usage["input_tokens"]) ?? 0, output: num(usage["output_tokens"]) ?? 0 };
          emitted.push({ type: "usage", input: this.turn.usage.input, output: this.turn.usage.output });
        }
        const reason = str(obj(response["incomplete_details"])["reason"]);
        this.turn.rawStop = reason ?? str(response["status"]);
        if (event["type"] === "response.failed") {
          this.turn.error = errorOf(response["error"]);
          this.turn.stop = "error";
        } else if (reason) {
          this.turn.stop = reason === "content_filter" ? "content_filter" : "max_tokens";
        } else {
          this.turn.stop = this.turn.refusal ? "refusal" : this.turn.toolCalls.length > 0 ? "tool_use" : "end";
        }
        break;
      }
      case "error":
        this.turn.error = errorOf(event);
        this.turn.stop = "error";
        break;
      default:
        break;
    }
    return emitted;
  }

  end(): ModelEvent[] {
    return doneEvent(this.turn);
  }
}

const CHAT_STOP: Record<string, Stop> = {
  stop: "end",
  end_turn: "end",
  tool_calls: "tool_use",
  function_call: "tool_use",
  length: "max_tokens",
  content_filter: "content_filter",
  error: "error",
};

class ChatReduce {
  readonly turn = emptyTurn();
  readonly #calls: { id: string; name: string; arguments: string; extra?: Record<string, unknown> }[] = [];
  #finish: string | undefined;

  push(frame: SseFrame): ModelEvent[] {
    const emitted: ModelEvent[] = [];
    if (frame.data === "[DONE]") return emitted;
    const chunk = obj(JSON.parse(frame.data));
    if (isObject(chunk["error"])) this.turn.error = errorOf(chunk["error"]);
    const usage = obj(chunk["usage"]);
    if (isObject(chunk["usage"])) {
      this.turn.usage = { input: num(usage["prompt_tokens"]) ?? 0, output: num(usage["completion_tokens"]) ?? 0 };
      emitted.push({ type: "usage", input: this.turn.usage.input, output: this.turn.usage.output });
    }
    const choices = Array.isArray(chunk["choices"]) ? chunk["choices"] : [];
    const choice = obj(choices[0]);
    const delta = obj(choice["delta"]);
    const text = str(delta["content"]) ?? "";
    this.turn.text += text;
    if (text.length > 0) emitted.push({ type: "text", text });
    this.turn.refusal += str(delta["refusal"]) ?? "";
    const toolCalls: unknown[] = Array.isArray(delta["tool_calls"]) ? delta["tool_calls"] : [];
    for (const raw of toolCalls) {
      const part = obj(raw);
      const fn = obj(part["function"]);
      const id = str(part["id"]);
      const index = num(part["index"]) ?? this.#openCall(id);
      const call = (this.#calls[index] ??= { id: "", name: "", arguments: "" });
      if (id) call.id = id;
      const { index: _index, id: _id, type: _type, function: _function, ...extra } = part;
      if (Object.keys(extra).length > 0) call.extra = { ...call.extra, ...extra };
      call.name += str(fn["name"]) ?? "";
      call.arguments += str(fn["arguments"]) ?? "";
    }
    this.#finish = str(choice["finish_reason"]) ?? this.#finish;
    return emitted;
  }

  #openCall(id: string | undefined): number {
    const last = this.#calls.length - 1;
    if (last < 0) return 0;
    const current = this.#calls[last];
    if (id !== undefined && id.length > 0 && current !== undefined && current.id.length > 0 && current.id !== id) return last + 1;
    return last;
  }

  end(): ModelEvent[] {
    const emitted: ModelEvent[] = [];
    this.turn.toolCalls = this.#calls.map((call) => {
      const tool: ToolCall = {
        id: call.id,
        name: call.name,
        arguments: call.arguments || "{}",
        ...(call.extra === undefined ? {} : { extra: call.extra }),
      };
      emitted.push({ type: "tool_call", call: tool });
      return tool;
    });
    this.turn.rawStop = this.#finish;
    if (this.turn.error) this.turn.stop = "error";
    else if (this.#finish) {
      // xAI documents no `tool_calls` finish reason, so a finished turn with calls is a tool turn.
      const stop = CHAT_STOP[this.#finish] ?? "end";
      this.turn.stop = stop !== "end" ? stop : this.turn.refusal ? "refusal" : this.turn.toolCalls.length > 0 ? "tool_use" : "end";
    }
    emitted.push(...doneEvent(this.turn));
    return emitted;
  }
}

export interface LiveReduce {
  readonly turn: Turn;
  push(frame: SseFrame): ModelEvent[];
  end(): ModelEvent[];
}

export function liveReduce(wire: Wire): LiveReduce {
  switch (wire) {
    case "messages":
      return new MessagesReduce();
    case "responses":
      return new ResponsesReduce();
    case "chat-completions":
      return new ChatReduce();
  }
}

export function reduceWire(wire: Wire, frames: Iterable<SseFrame>): { readonly turn: Turn; readonly events: readonly ModelEvent[] } {
  const live = liveReduce(wire);
  const events: ModelEvent[] = [];
  for (const frame of frames) events.push(...live.push(frame));
  events.push(...live.end());
  return { turn: live.turn, events };
}

export const reduce: Record<Wire, (frames: Iterable<SseFrame>) => Turn> = {
  messages: (frames) => reduceWire("messages", frames).turn,
  responses: (frames) => reduceWire("responses", frames).turn,
  "chat-completions": (frames) => reduceWire("chat-completions", frames).turn,
};

/** The fields `classify` reads from a failed HTTP response, whatever the provider's body shape. */
export function errorSignal(status: number, headers: Readonly<Record<string, string>>, body: unknown): ErrorSignal {
  const root: unknown = Array.isArray(body) ? (body as unknown[])[0] : body;
  const error = isObject(obj(root)["error"]) ? obj(obj(root)["error"]) : obj(root);
  const code = error["code"] ?? obj(error["details"])["error_code"];
  const retryHeader = headers["retry-after"];
  const retryInfo = (Array.isArray(error["details"]) ? error["details"] : [])
    .map(obj)
    .find((detail) => detail["@type"] === "type.googleapis.com/google.rpc.RetryInfo");
  const retryDelay = str(retryInfo?.["retryDelay"]);
  return {
    status,
    type: str(obj(error["metadata"])["error_type"]) ?? str(error["type"]) ?? str(error["status"]),
    code: typeof code === "number" || typeof code === "string" ? String(code) : undefined,
    message: str(error["message"]) ?? str(obj(root)["error"]),
    retryAfterSeconds:
      retryHeader !== undefined && /^\d+$/.test(retryHeader)
        ? Number(retryHeader)
        : retryDelay
          ? Number.parseFloat(retryDelay)
          : undefined,
  };
}
