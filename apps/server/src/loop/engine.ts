import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Attempt, Params, Result } from "@chaeyn/maru-protocol";
import { chainEntry, id, parse } from "@chaeyn/maru-protocol";
import { providerAccountFor } from "../accounts/accounts.js";
import { denyAllPending } from "../approvals/store.js";
import { beginTurnToken, endTurnToken } from "../approvals/token.js";
import { approveToolCall } from "../approvals/tool.js";
import { readBot } from "../bots/bots.js";
import {
  clipText,
  insertMessage,
  listStoredMessages,
  updateStep,
  type StepData,
} from "../conversations/messages.js";
import { appendEvent, newestSeq, withTransaction } from "../db/database.js";
import { int, text, textOrNull, type Row } from "../db/rows.js";
import type { TurnTrigger } from "../db/schema.js";
import { MethodError } from "../protocol/errors.js";
import type { Hub } from "../protocol/hub.js";
import {
  Cancelled,
  type FailureClass,
  type FetchLike,
  type ModelEvent,
  type ModelRequest,
  type ModelTool,
  type Provider,
  type ProviderAccount,
  type ToolCall,
} from "../providers/index.js";
import type { SecretStore } from "../secrets/store.js";
import { MODEL_TOOLS } from "../tools/catalog.js";
import { redactStoredText } from "../tools/redact.js";
import { contextFor } from "./context.js";

export { MODEL_TOOLS };

/** Model calls in one turn. The last call is sent with no tools (spec 0027 §2.2). */
export const STEP_LIMIT = 20;

/**
 * One stored tool call. The step row is inserted with status `running` and no
 * `result` before {@link executeTool} runs. A step that already has `result`
 * is never passed here.
 */
export interface StoredToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly botId: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly messageId: string;
  /** Aborted by `conversation.stop`. The runner stops the tool when this fires. */
  readonly signal: AbortSignal;
  readonly granted?: boolean;
}

export interface ToolOutcome {
  readonly status: "done" | "failed" | "denied";
  readonly summary: string;
  /** Sent back to the model as the tool result. */
  readonly text: string;
}

/**
 * Run one tool call. The default records a stored failure and does not run
 * anything, so a restart cannot run the call later. {@link setToolRunner}
 * installs the real tools.
 */
export function unavailableTool(call: StoredToolCall): Promise<ToolOutcome> {
  return Promise.resolve({
    status: "failed",
    summary: `tools are not available yet (${call.name})`,
    text: "tools are not available yet",
  });
}

let toolRunner: (call: StoredToolCall) => Promise<ToolOutcome> = unavailableTool;

export function executeTool(call: StoredToolCall): Promise<ToolOutcome> {
  return toolRunner(call);
}

/** Replace the process runner. Pass {@link unavailableTool} to restore the default. Returns the previous runner. */
export function setToolRunner(
  next: (call: StoredToolCall) => Promise<ToolOutcome>,
): (call: StoredToolCall) => Promise<ToolOutcome> {
  const previous = toolRunner;
  toolRunner = next;
  return previous;
}

export function runnerIs(candidate: (call: StoredToolCall) => Promise<ToolOutcome>): boolean {
  return toolRunner === candidate;
}

export type ProviderSource = (
  db: DatabaseSync,
  secrets: SecretStore,
  accountId: string,
) => Promise<{ readonly provider: Provider; readonly account: ProviderAccount }>;

/** What the loop needs. `Services` satisfies this; tests pass a fake provider. */
export interface LoopHost {
  readonly db: DatabaseSync;
  readonly hub: Hub;
  readonly secrets: SecretStore;
  readonly fetch: FetchLike;
  readonly now: () => Date;
  /** Defaults to {@link providerAccountFor}. */
  readonly loadProvider?: ProviderSource;
  /** Defaults to {@link MODEL_TOOLS}. The last step of a turn sends none. */
  readonly tools?: readonly ModelTool[];
}

interface ChainChoice {
  readonly account: string;
  readonly model: string;
}

interface ActiveTurn {
  readonly id: string;
  readonly conversationId: string;
  readonly botId: string;
  readonly trigger: TurnTrigger;
  readonly routineId: string | null;
  readonly prompt: string | null;
  readonly entry: ChainChoice | null;
  readonly accountLabel: string | null;
}

interface Collected {
  text: string;
  messageId: string | null;
  calls: ToolCall[];
  done: Extract<ModelEvent, { type: "done" }> | null;
}

/** The turn finished by another path. Do not overwrite its status. */
class TurnEnded extends Error {
  constructor() {
    super("turn ended");
    this.name = "TurnEnded";
  }
}

const controllers = new WeakMap<DatabaseSync, Map<string, AbortController>>();
const stopKeys = new WeakMap<DatabaseSync, Set<string>>();

/**
 * Store the user message and its turn, then return. The model is called
 * after this returns (spec 0027 §2.2, store before run).
 * The same message id returns the turn already stored.
 */
export function sendConversation(host: LoopHost, params: Params<"conversation.send">): Result<"conversation.send"> {
  const created = withTransaction(host.db, () => {
    const existing = host.db.prepare("SELECT conversation_id, turn_id FROM messages WHERE id = ?").get(params.id);
    if (existing !== undefined) {
      if (text(existing, "conversation_id") !== params.conversation) {
        throw new MethodError("conflict", "that message id belongs to another conversation");
      }
      const turnId = textOrNull(existing, "turn_id");
      if (turnId === null) throw new MethodError("conflict", "this message has no turn");
      return { messageId: params.id, turnId, launch: false };
    }
    requireConversation(host.db, params.conversation);
    const turnId = randomUUID();
    const queued = hasActiveWorkTurn(host.db, params.conversation);
    insertTurn(host, turnId, params.conversation, "user", queued, null, null);
    insertMessage(host.db, {
      id: params.id,
      conversationId: params.conversation,
      kind: "user",
      authorBotId: null,
      turnId,
      text: params.text,
      data: { attachments: params.attachments ?? [] },
      createdAt: nowIso(host),
      unread: false,
    });
    appendEvent(host.db, { type: "message", ref: params.id, createdAt: nowIso(host) });
    appendEvent(host.db, { type: "turn", ref: turnId, createdAt: nowIso(host) });
    return { messageId: params.id, turnId, launch: !queued };
  });
  host.hub.flush();
  if (created.launch) launch(host, created.turnId);
  return { message: created.messageId, turn: created.turnId };
}

/**
 * Start a turn that is not a new user message. A routine runs beside user
 * turns and does not read their history. `retry` waits behind a user turn;
 * task 1.6 calls this from `conversation.retry` with the stored prompt.
 */
export function startTurn(
  host: LoopHost,
  input: {
    readonly conversationId: string;
    readonly trigger: "worker" | "bot" | "routine" | "retry";
    readonly routineId?: string;
    readonly prompt?: string;
  },
): { readonly turn: string } {
  if (input.trigger === "routine") {
    if (input.prompt === undefined || input.prompt.length === 0) {
      throw new MethodError("invalid_params", "a routine turn needs a prompt");
    }
    if (input.routineId === undefined || !parse(id, input.routineId).ok) {
      throw new MethodError("invalid_params", "a routine turn needs a routine id");
    }
  }
  const turnId = randomUUID();
  const launchNow = withTransaction(host.db, () => {
    const conversation = requireConversation(host.db, input.conversationId);
    if (input.trigger === "routine" && conversation.kind !== "main") {
      throw new MethodError("invalid_params", "a routine runs in the bot's main conversation");
    }
    const queued = input.trigger !== "routine" && hasActiveWorkTurn(host.db, input.conversationId);
    insertTurn(
      host,
      turnId,
      input.conversationId,
      input.trigger,
      queued,
      input.routineId ?? null,
      input.prompt ?? null,
    );
    appendEvent(host.db, { type: "turn", ref: turnId, createdAt: nowIso(host) });
    return !queued;
  });
  host.hub.flush();
  if (launchNow) launch(host, turnId);
  return { turn: turnId };
}

/** Abort every running or queued turn in the conversation. The same key is applied once. */
export function stopConversation(host: LoopHost, params: Params<"conversation.stop">): Record<string, never> {
  requireConversation(host.db, params.conversation);
  if (alreadyStopped(host.db, params.key)) return {};
  const rows = host.db
    .prepare("SELECT id, queued FROM turns WHERE conversation_id = ? AND status = 'running'")
    .all(params.conversation);
  const active: string[] = [];
  for (const row of rows) {
    const id = text(row, "id");
    if (int(row, "queued") === 1) endTurn(host, id, { state: "stopped" }, false);
    else active.push(id);
  }
  for (const id of active) controllerFor(host.db, id)?.abort();
  host.hub.flush();
  return {};
}

/**
 * A turn left `running` when the process stopped. Called once at startup,
 * before the daemon accepts clients. Writes the interrupted row, including Retry.
 */
export function interruptRunningTurns(db: DatabaseSync, now: string): number {
  return withTransaction(db, () => {
    denyAllPending(db, now);
    const rows = db.prepare("SELECT id FROM turns WHERE status = 'running'").all();
    for (const row of rows) endTurnRow(db, text(row, "id"), { state: "interrupted" }, now);
    return rows.length;
  });
}

function launch(host: LoopHost, turnId: string): void {
  const existing = controllerMap(host.db).get(turnId);
  if (existing !== undefined) return;
  const controller = new AbortController();
  controllerMap(host.db).set(turnId, controller);
  // After the method's response. `setImmediate` runs once the current replies have been written.
  setImmediate(() => {
    void runTurn(host, turnId, controller.signal).catch(() => {
      // A closed database on shutdown rejects the write. The next start marks the turn interrupted.
    });
  });
}

async function runTurn(host: LoopHost, turnId: string, signal: AbortSignal): Promise<void> {
  let provider: Provider | undefined;
  try {
    if (isAborted(signal)) throw new Cancelled();
    const active = loadActive(host, turnId);
    if (active === null) return;
    beginTurnToken({ turnId: active.id, botId: active.botId, conversationId: active.conversationId });
    if (active.trigger === "routine" && (active.prompt === null || active.prompt.length === 0)) {
      endTurn(host, turnId, { state: "error", message: "this routine has no prompt", entry: active.entry, label: active.accountLabel });
      return;
    }
    if (active.entry === null) {
      endTurn(host, turnId, { state: "error", message: "this bot has no model", entry: null, label: null });
      return;
    }
    const loaded = await (host.loadProvider ?? providerAccountFor)(host.db, host.secrets, active.entry.account);
    provider = loaded.provider;
    if (isAborted(signal)) throw new Cancelled();
    for (let step = 0; step < STEP_LIMIT; step += 1) {
      if (isAborted(signal)) throw new Cancelled();
      if (!stillRunning(host.db, turnId)) return;
      const last = step === STEP_LIMIT - 1;
      const collected = await collect(host, active, loaded.provider, loaded.account, signal, last);
      if (isAborted(signal)) throw new Cancelled();
      if (!stillRunning(host.db, turnId)) return;
      if (collected.done === null) {
        endFromFailure(host, active, loaded.provider.classify(new Error("the stream ended before done")));
        return;
      }
      if (isFailureStop(collected.done.stop)) {
        endFromFailure(host, active, loaded.provider.classify(collected.done));
        return;
      }
      if (!last && collected.calls.length > 0) {
        await runTools(host, active, collected, signal, loaded.account.wire);
        continue;
      }
      finishAnswer(host, active, collected, loaded.account.wire);
      return;
    }
  } catch (error) {
    if (error instanceof TurnEnded) return;
    if (error instanceof Cancelled) {
      endQuiet(host, turnId, { state: "stopped" });
      return;
    }
    const failure = provider === undefined ? plainFailure(error) : provider.classify(error);
    if (failure.failure === "cancelled") {
      endQuiet(host, turnId, { state: "stopped" });
      return;
    }
    const active = loadActive(host, turnId);
    endQuiet(host, turnId, {
      state: "error",
      message: failure.message,
      entry: active?.entry ?? null,
      label: active?.accountLabel ?? null,
    });
  } finally {
    endTurnToken(turnId);
    controllerMap(host.db).delete(turnId);
  }
}

async function collect(
  host: LoopHost,
  active: ActiveTurn,
  provider: Provider,
  account: ProviderAccount,
  signal: AbortSignal,
  last: boolean,
): Promise<Collected> {
  const collected: Collected = { text: "", messageId: null, calls: [], done: null };
  const tools = toolsFor(host, last);
  const request: ModelRequest = {
    model: active.entry?.model ?? "",
    messages: contextFor(listStoredMessages(host.db, active.conversationId), active, active.prompt),
    signal,
    ...(tools === undefined ? {} : { tools }),
  };
  for await (const event of provider.stream(request, account, { fetch: host.fetch })) {
    if (isAborted(signal)) throw new Cancelled();
    if (event.type === "text") {
      const next = clipText(collected.text + event.text);
      const piece = next.slice(collected.text.length);
      if (piece.length === 0) continue;
      collected.text = next;
      if (collected.messageId === null) collected.messageId = randomUUID();
      const messageId = collected.messageId;
      const updated = host.db
        .prepare("UPDATE turns SET partial_message_id = ?, partial_text = ? WHERE id = ? AND status = 'running'")
        .run(messageId, collected.text, active.id);
      if (Number(updated.changes) === 0) throw new TurnEnded();
      host.hub.pass({
        event: "message.delta",
        seq: newestSeq(host.db),
        data: { conversation: active.conversationId, turn: active.id, message: messageId, text: piece },
      });
    } else if (event.type === "tool_call") {
      collected.calls.push(event.call);
    } else if (event.type === "done" && collected.done === null) {
      collected.done = event;
    }
  }
  return collected;
}

async function runTools(
  host: LoopHost,
  active: ActiveTurn,
  collected: Collected,
  signal: AbortSignal,
  wire: ProviderAccount["wire"],
): Promise<void> {
  const batch = randomUUID();
  const output = wire === "responses" ? collected.done?.output : undefined;
  const stored: { id: string; data: StepData }[] = [];
  withTransaction(host.db, () => {
    clearPartial(host.db, active.id);
    collected.calls.forEach((call, index) => {
      const id = index === 0 && collected.messageId !== null ? collected.messageId : randomUUID();
      const data: StepData = {
        tool: call.name.length > 0 ? call.name : "tool",
        status: "running",
        summary: "",
        narration: index === 0 && collected.text.length > 0 ? clipText(collected.text) : null,
        callId: call.id.length > 0 ? call.id : `call-${String(index)}`,
        arguments: call.arguments.length > 0 ? call.arguments : "{}",
        ...(call.extra === undefined ? {} : { extra: call.extra }),
        batch,
        ...(index === 0 && output !== undefined && output.length > 0 ? { output } : {}),
      };
      insertMessage(host.db, {
        id,
        conversationId: active.conversationId,
        kind: "step",
        authorBotId: active.botId,
        turnId: active.id,
        text: "",
        data,
        createdAt: nowIso(host),
        unread: false,
      });
      appendEvent(host.db, { type: "message", ref: id, createdAt: nowIso(host) });
      stored.push({ id, data });
    });
  });
  host.hub.flush();

  for (const step of stored) {
    if (isAborted(signal)) throw new Cancelled();
    const outcome = await approveToolCall(
      host,
      {
        id: step.data.callId,
        name: step.data.tool,
        arguments: step.data.arguments,
        ...(step.data.extra === undefined ? {} : { extra: step.data.extra }),
        botId: active.botId,
        conversationId: active.conversationId,
        turnId: active.id,
        messageId: step.id,
        signal,
      },
      executeTool,
    );
    if (isAborted(signal)) throw new Cancelled();
    const next: StepData = {
      ...step.data,
      status: outcome.status,
      summary: clipText(redactStoredText(outcome.summary)),
      result: clipText(redactStoredText(outcome.text)),
    };
    withTransaction(host.db, () => {
      updateStep(host.db, step.id, next);
      appendEvent(host.db, { type: "message", ref: step.id, createdAt: nowIso(host) });
    });
    host.hub.flush();
  }
}

function finishAnswer(host: LoopHost, active: ActiveTurn, collected: Collected, wire: ProviderAccount["wire"]): void {
  const output = wire === "responses" ? collected.done?.output ?? null : null;
  const messageId = collected.messageId ?? randomUUID();
  const textBody = clipText(collected.text);
  endTurn(host, active.id, {
    state: "done",
    entry: active.entry,
    label: active.accountLabel,
    answer: { messageId, text: textBody, output },
  });
}

function endFromFailure(host: LoopHost, active: ActiveTurn, failure: FailureClass): void {
  if (failure.failure === "cancelled") throw new Cancelled();
  endTurn(host, active.id, { state: "error", message: failure.message, entry: active.entry, label: active.accountLabel });
}

interface EndOptions {
  readonly state: "done" | "error" | "stopped" | "interrupted";
  readonly message?: string;
  readonly entry?: ChainChoice | null;
  readonly label?: string | null;
  readonly answer?: {
    readonly messageId: string;
    readonly text: string;
    readonly output: readonly unknown[] | null;
  };
}

function endQuiet(host: LoopHost, turnId: string, options: EndOptions): void {
  try {
    endTurn(host, turnId, options);
  } catch {
    // The database may already be closed. Startup marks a leftover running turn interrupted.
  }
}

function endTurn(host: LoopHost, turnId: string, options: EndOptions, claim = true): void {
  const conversationId = withTransaction(host.db, () => endTurnRow(host.db, turnId, options, nowIso(host)));
  if (conversationId === null) return;
  host.hub.flush();
  if (claim) claimNext(host, conversationId);
}

/** Returns the conversation id when this call wrote the end, else null. */
function endTurnRow(db: DatabaseSync, turnId: string, options: EndOptions, now: string): string | null {
  const row = db.prepare("SELECT conversation_id, trigger, status, attempts, routine_id FROM turns WHERE id = ?").get(turnId);
  if (row === undefined || text(row, "status") !== "running") return null;
  const conversationId = text(row, "conversation_id");
  const trigger = triggerFrom(text(row, "trigger"));
  const routineId = textOrNull(row, "routine_id");
  failOpenSteps(db, turnId, options.state === "interrupted" ? "interrupted" : "stopped", now);
  const attempts = options.state === "done" || options.state === "error" ? attemptsFor(options, row) : attemptsFrom(row);
  const error = options.state === "error" ? clipText(options.message ?? "the turn failed") : null;
  db.prepare(
    `UPDATE turns
     SET status = ?, queued = 0, ended_at = ?, attempts = ?, error = ?, status_text = NULL,
         partial_message_id = NULL, partial_text = NULL
     WHERE id = ? AND status = 'running'`,
  ).run(options.state, now, JSON.stringify(attempts), error, turnId);
  writeEndRow(db, conversationId, turnId, trigger, routineId, options, now);
  appendEvent(db, { type: "turn", ref: turnId, createdAt: now });
  return conversationId;
}

function writeEndRow(
  db: DatabaseSync,
  conversationId: string,
  turnId: string,
  trigger: TurnTrigger,
  routineId: string | null,
  options: EndOptions,
  now: string,
): void {
  const botId = botOf(db, conversationId);
  if (options.state === "done" && trigger === "routine") {
    const messageId = options.answer?.messageId ?? randomUUID();
    insertMessage(db, {
      id: messageId,
      conversationId,
      kind: "card",
      authorBotId: botId,
      turnId,
      text: options.answer?.text ?? "",
      data: { routine: routineId },
      createdAt: now,
      unread: true,
    });
    appendEvent(db, { type: "message", ref: messageId, createdAt: now });
    appendEvent(db, { type: "conversation", ref: conversationId, createdAt: now });
    return;
  }
  if (options.state === "done") {
    const messageId = options.answer?.messageId ?? randomUUID();
    const output = options.answer?.output;
    insertMessage(db, {
      id: messageId,
      conversationId,
      kind: "assistant",
      authorBotId: botId,
      turnId,
      text: options.answer?.text ?? "",
      data: {
        post: "reply",
        attachments: [],
        model: options.entry ?? null,
        ...(output !== undefined && output !== null && output.length > 0 ? { output } : {}),
      },
      createdAt: now,
      unread: true,
    });
    appendEvent(db, { type: "message", ref: messageId, createdAt: now });
    appendEvent(db, { type: "conversation", ref: conversationId, createdAt: now });
    return;
  }
  if (options.state === "error" && trigger === "routine") {
    const messageId = randomUUID();
    insertMessage(db, {
      id: messageId,
      conversationId,
      kind: "card",
      authorBotId: botId,
      turnId,
      text: clipText(options.message ?? "the turn failed"),
      data: { routine: routineId },
      createdAt: now,
      unread: true,
    });
    appendEvent(db, { type: "message", ref: messageId, createdAt: now });
    appendEvent(db, { type: "conversation", ref: conversationId, createdAt: now });
    return;
  }
  const messageId = randomUUID();
  const eventType = options.state === "error" ? "turn-failed" : options.state === "stopped" ? "turn-stopped" : "turn-interrupted";
  const eventText =
    options.state === "error"
      ? clipText(options.message ?? "the turn failed")
      : options.state === "stopped"
        ? "Stopped."
        : "Interrupted. Retry to run this turn again.";
  insertMessage(db, {
    id: messageId,
    conversationId,
    kind: "event",
    authorBotId: null,
    turnId,
    text: eventText,
    data: { type: eventType },
    createdAt: now,
    unread: false,
  });
  appendEvent(db, { type: "message", ref: messageId, createdAt: now });
}

function failOpenSteps(db: DatabaseSync, turnId: string, reason: string, now: string): void {
  const rows = db.prepare("SELECT id, data FROM messages WHERE turn_id = ? AND kind = 'step'").all(turnId);
  for (const row of rows) {
    const id = text(row, "id");
    const current = readStep(row);
    if (current !== null && typeof current.result === "string" && current.status !== "running") continue;
    const next: StepData = {
      tool: current?.tool ?? "tool",
      status: "failed",
      summary: current !== null && current.summary.length > 0 ? current.summary : reason,
      narration: current?.narration ?? null,
      callId: current?.callId ?? "call-stopped",
      arguments: current?.arguments ?? "{}",
      ...(current?.extra === undefined ? {} : { extra: current.extra }),
      batch: current?.batch ?? "batch-stopped",
      ...(current?.output === undefined ? {} : { output: current.output }),
      result: current?.result ?? reason,
    };
    updateStep(db, id, next);
    appendEvent(db, { type: "message", ref: id, createdAt: now });
  }
}

function claimNext(host: LoopHost, conversationId: string): void {
  const next = withTransaction(host.db, () => {
    if (hasActiveWorkTurn(host.db, conversationId)) return null;
    const row = host.db
      .prepare(
        `SELECT id FROM turns
         WHERE conversation_id = ? AND status = 'running' AND queued = 1
         ORDER BY rowid ASC LIMIT 1`,
      )
      .get(conversationId);
    if (row === undefined) return null;
    const id = text(row, "id");
    const updated = host.db
      .prepare("UPDATE turns SET queued = 0 WHERE id = ? AND status = 'running' AND queued = 1")
      .run(id);
    if (Number(updated.changes) === 0) return null;
    appendEvent(host.db, { type: "turn", ref: id, createdAt: nowIso(host) });
    return id;
  });
  if (next === null) return;
  host.hub.flush();
  launch(host, next);
}

function loadActive(host: LoopHost, turnId: string): ActiveTurn | null {
  const row = host.db
    .prepare("SELECT conversation_id, trigger, status, queued, routine_id, prompt FROM turns WHERE id = ?")
    .get(turnId);
  if (row === undefined || text(row, "status") !== "running" || int(row, "queued") === 1) return null;
  const conversationId = text(row, "conversation_id");
  const conversation = requireConversation(host.db, conversationId);
  const entry = chainHead(host.db, conversationId, conversation.botId);
  return {
    id: turnId,
    conversationId,
    botId: conversation.botId,
    trigger: triggerFrom(text(row, "trigger")),
    routineId: textOrNull(row, "routine_id"),
    prompt: textOrNull(row, "prompt"),
    entry,
    accountLabel: entry === null ? null : accountLabel(host.db, entry.account),
  };
}

function insertTurn(
  host: LoopHost,
  turnId: string,
  conversationId: string,
  trigger: TurnTrigger,
  queued: boolean,
  routineId: string | null,
  prompt: string | null,
): void {
  host.db
    .prepare(
      `INSERT INTO turns (
        id, conversation_id, trigger, status, started_at, ended_at, attempts, error, queued, routine_id, prompt
      ) VALUES (?, ?, ?, 'running', ?, NULL, '[]', NULL, ?, ?, ?)`,
    )
    .run(turnId, conversationId, trigger, nowIso(host), queued ? 1 : 0, routineId, prompt);
}

function hasActiveWorkTurn(db: DatabaseSync, conversationId: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM turns
         WHERE conversation_id = ? AND status = 'running' AND queued = 0 AND trigger != 'routine'
         LIMIT 1`,
      )
      .get(conversationId) !== undefined
  );
}

function stillRunning(db: DatabaseSync, turnId: string): boolean {
  const row = db.prepare("SELECT status, queued FROM turns WHERE id = ?").get(turnId);
  return row !== undefined && text(row, "status") === "running" && int(row, "queued") === 0;
}

function clearPartial(db: DatabaseSync, turnId: string): void {
  db.prepare("UPDATE turns SET partial_message_id = NULL, partial_text = NULL WHERE id = ?").run(turnId);
}

function chainHead(db: DatabaseSync, conversationId: string, botId: string): ChainChoice | null {
  const row = db.prepare("SELECT model_override FROM conversations WHERE id = ?").get(conversationId);
  const raw = row === undefined ? null : textOrNull(row, "model_override");
  if (raw !== null) {
    const parsed = parse(chainEntry, JSON.parse(raw) as unknown);
    if (!parsed.ok) throw new Error("stored model override does not match the protocol");
    return parsed.value;
  }
  const bot = readBot(db, botId);
  return bot?.chain[0] ?? null;
}

function accountLabel(db: DatabaseSync, accountId: string): string {
  const row = db.prepare("SELECT label FROM accounts WHERE id = ?").get(accountId);
  if (row === undefined) return accountId.slice(0, 200);
  return text(row, "label");
}

function requireConversation(db: DatabaseSync, id: string): { readonly botId: string; readonly kind: string } {
  const row = db.prepare("SELECT bot_id, kind FROM conversations WHERE id = ?").get(id);
  if (row === undefined) throw new MethodError("not_found", `no conversation ${id}`);
  return { botId: text(row, "bot_id"), kind: text(row, "kind") };
}

function botOf(db: DatabaseSync, conversationId: string): string | null {
  const row = db.prepare("SELECT bot_id FROM conversations WHERE id = ?").get(conversationId);
  return row === undefined ? null : text(row, "bot_id");
}

function attemptsFor(options: EndOptions, row: Row): Attempt[] {
  if (options.entry === undefined || options.entry === null || options.label === undefined || options.label === null) {
    return attemptsFrom(row);
  }
  const outcome = options.state === "done" ? "answered" : "failed";
  const attempt: Attempt = {
    account: options.entry.account,
    accountLabel: options.label,
    model: options.entry.model,
    outcome,
    error: outcome === "failed" ? clipText(options.message ?? "the turn failed") : null,
  };
  return [attempt];
}

function attemptsFrom(row: Row): Attempt[] {
  const raw = textOrNull(row, "attempts");
  if (raw === null) return [];
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed) ? (parsed as Attempt[]) : [];
}

function readStep(row: Row): StepData | null {
  const raw = textOrNull(row, "data");
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const data = value as Record<string, unknown>;
    const status = data["status"];
    const stepStatus = status === "running" || status === "done" || status === "failed" || status === "denied" ? status : "failed";
    const extra = recordField(data["extra"]);
    const output = Array.isArray(data["output"]) ? data["output"] : undefined;
    const result = data["result"];
    return {
      tool: typeof data["tool"] === "string" && data["tool"].length > 0 ? data["tool"] : "tool",
      status: stepStatus,
      summary: typeof data["summary"] === "string" ? data["summary"] : "",
      narration: typeof data["narration"] === "string" && data["narration"].length > 0 ? data["narration"] : null,
      callId: typeof data["callId"] === "string" && data["callId"].length > 0 ? data["callId"] : "call",
      arguments: typeof data["arguments"] === "string" && data["arguments"].length > 0 ? data["arguments"] : "{}",
      ...(extra === null ? {} : { extra }),
      batch: typeof data["batch"] === "string" && data["batch"].length > 0 ? data["batch"] : "batch",
      ...(output === undefined ? {} : { output }),
      ...(typeof result === "string" ? { result } : {}),
    };
  } catch {
    return null;
  }
}

function toolsFor(host: LoopHost, last: boolean): readonly ModelTool[] | undefined {
  if (last) return undefined;
  const tools = host.tools ?? MODEL_TOOLS;
  return tools.length > 0 ? tools : undefined;
}

function isFailureStop(stop: Extract<ModelEvent, { type: "done" }>["stop"]): boolean {
  return stop === "refusal" || stop === "content_filter" || stop === "context_window" || stop === "error";
}

function plainFailure(error: unknown): FailureClass {
  const message = error instanceof MethodError ? error.message : error instanceof Error ? error.message : "the turn failed";
  return { failure: "network", action: "retry", retryAfterSeconds: null, message: clipText(message) };
}

function triggerFrom(value: string): TurnTrigger {
  if (value === "user" || value === "worker" || value === "bot" || value === "routine" || value === "retry") return value;
  throw new Error(`unknown turn trigger ${value}`);
}

function recordField(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function controllerMap(db: DatabaseSync): Map<string, AbortController> {
  const map = controllers.get(db) ?? new Map<string, AbortController>();
  if (!controllers.has(db)) controllers.set(db, map);
  return map;
}

function controllerFor(db: DatabaseSync, turnId: string): AbortController | undefined {
  return controllers.get(db)?.get(turnId);
}

function alreadyStopped(db: DatabaseSync, key: string): boolean {
  const keys = stopKeys.get(db) ?? new Set<string>();
  if (!stopKeys.has(db)) stopKeys.set(db, keys);
  if (keys.has(key)) return true;
  keys.add(key);
  return false;
}

function nowIso(host: LoopHost): string {
  return host.now().toISOString();
}

/** Read through a function so a check is not narrowed to false across an await. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}
