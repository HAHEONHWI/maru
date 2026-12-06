import type { DatabaseSync } from "node:sqlite";
import { providerAccountFor } from "../accounts/accounts.js";
import { listStoredMessages, type StoredMessage } from "../conversations/messages.js";
import { withTransaction } from "../db/database.js";
import { textOrNull, type Row } from "../db/rows.js";
import {
  Cancelled,
  type FetchLike,
  type ModelContent,
  type Provider,
  type ProviderAccount,
  type Stop,
} from "../providers/index.js";
import type { SecretStore } from "../secrets/store.js";
import { redactStoredText } from "../tools/redact.js";
import { earlierResult, toContents } from "./context.js";
import { estimateTokens } from "./tokens.js";

const WINDOW_FRACTION = 0.85;
const SUMMARY_RESERVE_TOKENS = 256;
const FOLD_CHAR_CAP = 12_000;
const SUMMARY_CHAR_CAP = 6_000;
const SUMMARY_MAX_TOKENS = 1024;
const OMITTED_LINE = "Older text was omitted and remains searchable with history.";

const SUMMARY_SYSTEM = [
  "Summarize this conversation so a different model can continue it.",
  "Keep facts, decisions, names, and open questions.",
  "Leave out greetings.",
  "Write plain prose.",
].join("\n");

type AccountLoader = (
  db: DatabaseSync,
  secrets: SecretStore,
  accountId: string,
) => Promise<{ readonly provider: Provider; readonly account: ProviderAccount }>;

export interface CompactRequest {
  readonly conversationId: string;
  readonly turnId: string;
  readonly account: string;
  readonly model: string;
  readonly db: DatabaseSync;
  readonly secrets: SecretStore;
  readonly fetch: FetchLike;
  readonly loadProvider?: AccountLoader;
  readonly signal: AbortSignal;
  readonly reason: "near-window" | "too-long";
  readonly extraTokens: number;
  readonly effort?: string | null;
  readonly onFolded?: (fold: readonly StoredMessage[]) => void;
}

export function readCompaction(
  db: DatabaseSync,
  conversationId: string,
): { text: string; throughSeq: number | null } {
  const row = db
    .prepare("SELECT context_summary, summarized_through_seq FROM conversations WHERE id = ?")
    .get(conversationId);
  if (row === undefined) return { text: "", throughSeq: null };
  return {
    text: textOrNull(row, "context_summary") ?? "",
    throughSeq: integerOrNull(row, "summarized_through_seq"),
  };
}

export async function compactTurn(request: CompactRequest): Promise<boolean> {
  if (isQuick(request.db, request.conversationId)) return false;
  const stored = readCompaction(request.db, request.conversationId);
  const live = listStoredMessages(request.db, request.conversationId, stored.throughSeq);
  const window = contextWindow(request.db, request.account, request.model);
  if (request.reason === "near-window") {
    if (window === null) return false;
    const used = countedTokens(request.extraTokens, stored.text, live, request.turnId);
    if (used < window * WINDOW_FRACTION) return false;
  }
  const fold = rowsToFold(request.reason, live, request.turnId, window, request.extraTokens + estimateTokens(stored.text));
  if (fold.length === 0) return false;
  if (isAborted(request.signal)) throw new Cancelled();
  const summary = await summarize(request, stored.text, fold);
  if (summary === null) return false;
  if (isAborted(request.signal)) throw new Cancelled();
  const covered = newestSeq(fold);
  if (covered <= 0) return false;
  const written = writeSummary(request.db, request.conversationId, summary, covered);
  if (written) request.onFolded?.(fold);
  return written;
}

async function summarize(request: CompactRequest, previous: string, fold: readonly StoredMessage[]): Promise<string | null> {
  try {
    const load = request.loadProvider ?? providerAccountFor;
    const loaded = await load(request.db, request.secrets, request.account);
    if (isAborted(request.signal)) throw new Cancelled();
    return await readSummary(loaded.provider, loaded.account, request, sourceText(previous, fold));
  } catch (error) {
    if (error instanceof Cancelled) throw error;
    if (isAborted(request.signal)) throw new Cancelled();
    return null;
  }
}

async function readSummary(
  provider: Provider,
  account: ProviderAccount,
  request: CompactRequest,
  source: string,
): Promise<string | null> {
  let text = "";
  let stop: Stop | null = null;
  for await (const event of provider.stream(
    {
      model: request.model,
      system: SUMMARY_SYSTEM,
      messages: [{ role: "user", text: source }],
      maxTokens: SUMMARY_MAX_TOKENS,
      signal: request.signal,
      ...(request.effort === undefined || request.effort === null || request.effort.length === 0
        ? {}
        : { effort: request.effort }),
    },
    account,
    { fetch: request.fetch },
  )) {
    if (isAborted(request.signal)) throw new Cancelled();
    switch (event.type) {
      case "text":
        text += event.text;
        break;
      case "done":
        if (stop === null) stop = event.stop;
        break;
      case "text_taken":
        text = "";
        break;
      case "tool_call":
      case "usage":
      case "activity":
        break;
      default: {
        const unreachable: never = event;
        throw new Error(`unhandled model event ${JSON.stringify(unreachable)}`);
      }
    }
  }
  if (stop === null || failedStop(stop)) return null;
  const summary = redactStoredText(text).trim();
  return summary.length === 0 ? null : summary;
}

function writeSummary(db: DatabaseSync, conversationId: string, summary: string, throughSeq: number): boolean {
  return withTransaction(db, () => {
    const updated = db
      .prepare(
        `UPDATE conversations
         SET context_summary = ?, summarized_through_seq = ?
         WHERE id = ? AND (summarized_through_seq IS NULL OR summarized_through_seq < ?)`,
      )
      .run(summary, throughSeq, conversationId, throughSeq);
    return Number(updated.changes) > 0;
  });
}

function rowsToFold(
  reason: CompactRequest["reason"],
  live: readonly StoredMessage[],
  turnId: string,
  window: number | null,
  prefixTokens: number,
): StoredMessage[] {
  const open = live.filter((row) => row.message.turn !== turnId);
  if (reason === "too-long") return open;
  if (window === null) return [];
  let protectedTokens = 0;
  for (const row of live) {
    if (row.message.turn === turnId) protectedTokens += rowTokens(row, turnId);
  }
  const budget = Math.floor(window * WINDOW_FRACTION) - SUMMARY_RESERVE_TOKENS - prefixTokens - protectedTokens;
  let used = 0;
  let kept = 0;
  for (let index = open.length - 1; index >= 0; index -= 1) {
    const row = open[index];
    if (row === undefined) break;
    const next = used + rowTokens(row, turnId);
    if (next > budget) break;
    used = next;
    kept += 1;
  }
  return open.slice(0, open.length - kept);
}

function sourceText(previous: string, fold: readonly StoredMessage[]): string {
  const summary = previous.length <= SUMMARY_CHAR_CAP ? previous : previous.slice(0, SUMMARY_CHAR_CAP);
  const rendered = toContents(fold).map(renderContent).filter((part) => part.length > 0).join("\n");
  const clipped = rendered.length > FOLD_CHAR_CAP;
  const body = clipped ? rendered.slice(rendered.length - FOLD_CHAR_CAP) : rendered;
  const folded = clipped ? `${OMITTED_LINE}\n${body}` : body;
  if (summary.length === 0) return folded;
  if (folded.length === 0) return summary;
  return `${summary}\n\n${folded}`;
}

function renderContent(content: ModelContent): string {
  switch (content.role) {
    case "user":
    case "tool":
      return content.text;
    case "assistant": {
      const calls = (content.toolCalls ?? []).map((call) => `${call.name} ${call.arguments}`);
      return [content.text, ...calls].filter((part) => part.length > 0).join("\n");
    }
    default: {
      const unreachable: never = content;
      throw new Error(`unhandled content ${JSON.stringify(unreachable)}`);
    }
  }
}

function contextWindow(db: DatabaseSync, account: string, model: string): number | null {
  const row = db.prepare("SELECT context_size FROM models WHERE account_id = ? AND model_id = ?").get(account, model);
  if (row === undefined) return null;
  return integerOrNull(row, "context_size");
}

function countedTokens(extraTokens: number, summary: string, rows: readonly StoredMessage[], turnId: string): number {
  let total = extraTokens + estimateTokens(summary);
  for (const row of rows) total += rowTokens(row, turnId);
  return total;
}

function rowTokens(row: StoredMessage, turnId: string): number {
  const message = row.message;
  switch (message.kind) {
    case "user":
      return estimateTokens(message.text) + estimateTokens(row.recall ?? "") + estimateTokens(row.reactions ?? "");
    case "assistant":
    case "event":
    case "card":
    case "connect":
      return estimateTokens(message.text);
    case "step": {
      const result = row.step?.result ?? "";
      return (
        estimateTokens(message.summary) +
        estimateTokens(row.step?.narration ?? "") +
        estimateTokens(message.turn === turnId ? result : earlierResult(result))
      );
    }
    default: {
      const unreachable: never = message;
      throw new Error(`unhandled message ${JSON.stringify(unreachable)}`);
    }
  }
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function newestSeq(rows: readonly StoredMessage[]): number {
  let seq = 0;
  for (const row of rows) {
    if (row.message.seq > seq) seq = row.message.seq;
  }
  return seq;
}

function failedStop(stop: Stop): boolean {
  switch (stop) {
    case "refusal":
    case "content_filter":
    case "context_window":
    case "error":
      return true;
    case "end":
    case "tool_use":
    case "max_tokens":
      return false;
    default: {
      const unreachable: never = stop;
      return unreachable;
    }
  }
}

function isQuick(db: DatabaseSync, conversationId: string): boolean {
  const row = db.prepare("SELECT kind FROM conversations WHERE id = ?").get(conversationId);
  return row !== undefined && row.kind === "quick";
}

function integerOrNull(row: Row, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}
