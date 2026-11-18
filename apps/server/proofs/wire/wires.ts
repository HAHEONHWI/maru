import type { SseFrame } from "./sse.ts";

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

function reduceMessages(frames: Iterable<SseFrame>): Turn {
  const turn = emptyTurn();
  const blocks = new Map<number, { type: string; id: string; name: string; json: string }>();
  for (const frame of frames) {
    const event = obj(JSON.parse(frame.data));
    switch (event["type"]) {
      case "message_start": {
        const usage = obj(obj(event["message"])["usage"]);
        turn.usage = { input: num(usage["input_tokens"]) ?? 0, output: num(usage["output_tokens"]) ?? 0 };
        break;
      }
      case "content_block_start": {
        const block = obj(event["content_block"]);
        blocks.set(num(event["index"]) ?? -1, {
          type: str(block["type"]) ?? "",
          id: str(block["id"]) ?? "",
          name: str(block["name"]) ?? "",
          json: "",
        });
        break;
      }
      case "content_block_delta": {
        const delta = obj(event["delta"]);
        const block = blocks.get(num(event["index"]) ?? -1);
        if (delta["type"] === "text_delta") turn.text += str(delta["text"]) ?? "";
        else if (delta["type"] === "input_json_delta" && block) block.json += str(delta["partial_json"]) ?? "";
        break;
      }
      case "content_block_stop": {
        const block = blocks.get(num(event["index"]) ?? -1);
        if (block?.type === "tool_use") {
          turn.toolCalls.push({ id: block.id, name: block.name, arguments: block.json || "{}" });
        }
        break;
      }
      case "message_delta": {
        turn.rawStop = str(obj(event["delta"])["stop_reason"]);
        const output = num(obj(event["usage"])["output_tokens"]);
        if (turn.usage && output !== undefined) turn.usage.output = output;
        break;
      }
      case "message_stop":
        turn.stop = MESSAGES_STOP[turn.rawStop ?? ""] ?? "end";
        break;
      case "error":
        turn.error = errorOf(event["error"]);
        turn.stop = "error";
        break;
    }
  }
  return turn;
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

function reduceResponses(frames: Iterable<SseFrame>): Turn {
  const turn = emptyTurn();
  for (const frame of frames) {
    const event = obj(JSON.parse(frame.data));
    switch (event["type"]) {
      case "response.output_text.delta":
        turn.text += str(event["delta"]) ?? "";
        break;
      case "response.refusal.delta":
        turn.refusal += str(event["delta"]) ?? "";
        break;
      case "response.output_item.done": {
        const item = obj(event["item"]);
        turn.output.push(item);
        if (item["type"] === "function_call") {
          turn.toolCalls.push({
            id: str(item["call_id"]) ?? "",
            name: str(item["name"]) ?? "",
            arguments: str(item["arguments"]) ?? "{}",
          });
        }
        break;
      }
      case "response.completed":
      case "response.incomplete":
      case "response.failed": {
        const response = obj(event["response"]);
        const usage = obj(response["usage"]);
        if (isObject(response["usage"])) {
          turn.usage = { input: num(usage["input_tokens"]) ?? 0, output: num(usage["output_tokens"]) ?? 0 };
        }
        const reason = str(obj(response["incomplete_details"])["reason"]);
        turn.rawStop = reason ?? str(response["status"]);
        if (event["type"] === "response.failed") {
          turn.error = errorOf(response["error"]);
          turn.stop = "error";
        } else if (reason) {
          turn.stop = reason === "content_filter" ? "content_filter" : "max_tokens";
        } else {
          turn.stop = turn.refusal ? "refusal" : turn.toolCalls.length > 0 ? "tool_use" : "end";
        }
        break;
      }
      case "error":
        turn.error = errorOf(event);
        turn.stop = "error";
        break;
    }
  }
  return turn;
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

function reduceChatCompletions(frames: Iterable<SseFrame>): Turn {
  const turn = emptyTurn();
  const calls: { id: string; name: string; arguments: string; extra?: Record<string, unknown> }[] = [];
  let finish: string | undefined;
  for (const frame of frames) {
    if (frame.data === "[DONE]") continue;
    const chunk = obj(JSON.parse(frame.data));
    if (isObject(chunk["error"])) turn.error = errorOf(chunk["error"]);
    const usage = obj(chunk["usage"]);
    if (isObject(chunk["usage"])) {
      turn.usage = { input: num(usage["prompt_tokens"]) ?? 0, output: num(usage["completion_tokens"]) ?? 0 };
    }
    const choices = Array.isArray(chunk["choices"]) ? chunk["choices"] : [];
    const choice = obj(choices[0]);
    const delta = obj(choice["delta"]);
    turn.text += str(delta["content"]) ?? "";
    turn.refusal += str(delta["refusal"]) ?? "";
    const toolCalls: unknown[] = Array.isArray(delta["tool_calls"]) ? delta["tool_calls"] : [];
    for (const raw of toolCalls) {
      const part = obj(raw);
      const fn = obj(part["function"]);
      const id = str(part["id"]);
      // A part with no index continues the last call unless it carries a new id.
      const index = num(part["index"]) ?? (id && calls.at(-1)?.id !== id ? calls.length : calls.length - 1);
      const call = (calls[index] ??= { id: "", name: "", arguments: "" });
      if (id) call.id = id;
      const { index: _index, id: _id, type: _type, function: _function, ...extra } = part;
      if (Object.keys(extra).length > 0) call.extra = { ...call.extra, ...extra };
      call.name += str(fn["name"]) ?? "";
      call.arguments += str(fn["arguments"]) ?? "";
    }
    finish = str(choice["finish_reason"]) ?? finish;
  }
  turn.toolCalls = calls.map((call) => ({ ...call, arguments: call.arguments || "{}" }));
  turn.rawStop = finish;
  if (turn.error) turn.stop = "error";
  else if (finish) {
    // xAI documents no `tool_calls` finish reason, so a finished turn with calls is a tool turn.
    const stop = CHAT_STOP[finish] ?? "end";
    turn.stop = stop !== "end" ? stop : turn.refusal ? "refusal" : turn.toolCalls.length > 0 ? "tool_use" : "end";
  }
  return turn;
}

export const reduce: Record<Wire, (frames: Iterable<SseFrame>) => Turn> = {
  messages: reduceMessages,
  responses: reduceResponses,
  "chat-completions": reduceChatCompletions,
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
