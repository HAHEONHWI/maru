import type { DatabaseSync } from "node:sqlite";
import {
  HTTP_PROVIDERS,
  parse,
  timestamp,
  type Account,
  type Params,
  type Result,
} from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { text, textOrNull, type Row } from "../db/rows.js";
import { DaemonError } from "../daemon/errors.js";
import { MethodError } from "../protocol/errors.js";
import type { SecretStore } from "../secrets/store.js";
import {
  Cancelled,
  DEFAULT_BASE_URL,
  providerFor,
  wireForProvider,
  type FetchLike,
  type Provider,
  type ProviderAccount,
} from "../providers/index.js";

const COLUMNS = "id, provider, kind, label, base_url, status, error, skip_until";

/**
 * The sealed id is the account id. The store allows 128 characters and an
 * account id already uses that, so a prefix would not fit. API keys are the
 * only values stored under account ids.
 */
export function listAccounts(db: DatabaseSync): { accounts: Account[] } {
  const accounts = db
    .prepare(`SELECT ${COLUMNS} FROM accounts ORDER BY label, id`)
    .all()
    .map((row) => toAccount(row));
  return { accounts };
}

/** The protocol account, or null. Never includes the API key. */
export function readAccount(db: DatabaseSync, id: string): Account | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`).get(id);
  return row === undefined ? null : toAccount(row);
}

/**
 * The adapter and the in-memory key for one account. Task 1.3 calls this at
 * the start of a model attempt. A locked store or a missing key throws
 * `MethodError`; the account's `status` is not consulted here.
 */
export async function providerAccountFor(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
): Promise<{ readonly provider: Provider; readonly account: ProviderAccount }> {
  const row = readRow(db, id);
  if (row === undefined) throw new MethodError("not_found", `no account ${id}`);
  const wire = wireForProvider(row.provider);
  if (row.kind !== "api-key" || wire === undefined || (row.provider !== "anthropic" && row.provider !== "openai")) {
    throw new MethodError("unavailable", "this account has no adapter yet");
  }
  if (secrets.locked()) throw lockedError(secrets);
  let apiKey: string | null;
  try {
    apiKey = await secrets.get(id);
  } catch (error) {
    rethrowSeal(error);
  }
  if (apiKey === null) throw new MethodError("unavailable", "this account has no API key");
  return {
    provider: providerFor(wire),
    account: {
      id,
      provider: row.provider,
      wire,
      baseUrl: row.baseUrl ?? DEFAULT_BASE_URL[row.provider],
      apiKey,
    },
  };
}

/**
 * Store an API key and the account row. The client chooses the id, so a
 * resend returns the account already stored and does not replace its key.
 */
export async function addAccount(
  db: DatabaseSync,
  secrets: SecretStore,
  params: Params<"account.add">,
  now: string,
): Promise<Account> {
  if (params.kind === "subscription") {
    throw new MethodError("unavailable", "subscription accounts are not available yet");
  }
  if (wireForProvider(params.provider) === undefined) {
    throw new MethodError("unavailable", "the chat-completions format is not available yet");
  }
  const existing = readAccount(db, params.id);
  if (existing !== null) {
    if (!secrets.locked()) await repairKey(secrets, params.id, params.apiKey);
    return existing;
  }
  if (secrets.locked()) throw lockedError(secrets);
  try {
    await secrets.put(params.id, params.apiKey);
  } catch (error) {
    rethrowSeal(error);
  }
  try {
    return withTransaction(db, () => insertAccount(db, params, now));
  } catch (error) {
    const stored = readAccount(db, params.id);
    if (stored !== null) return stored;
    await discardKey(secrets, params.id);
    throw error;
  }
}

export async function removeAccount(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
  now: string,
): Promise<Record<string, never>> {
  if (secrets.locked()) throw lockedError(secrets);
  try {
    await secrets.delete(id);
  } catch (error) {
    rethrowSeal(error);
  }
  const existing = readAccount(db, id);
  if (existing === null) return {};
  withTransaction(db, () => {
    db.prepare("DELETE FROM models WHERE account_id = ?").run(id);
    db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
    appendEvent(db, { type: "account", ref: id, createdAt: now });
  });
  return {};
}

/** Ask the provider for its model list. The key is not part of the result. */
export async function testAccount(
  db: DatabaseSync,
  secrets: SecretStore,
  fetchImpl: FetchLike,
  id: string,
  now: string,
): Promise<Result<"account.test">> {
  const loaded = await providerAccountFor(db, secrets, id);
  try {
    await loaded.provider.models(loaded.account, { fetch: fetchImpl });
  } catch (error) {
    if (error instanceof Cancelled) throw error;
    const failure = loaded.provider.classify(error);
    if (failure.failure === "cancelled") throw new Cancelled();
    const message = clip(failure.message);
    const status = failure.action === "skip" ? "unusable" : undefined;
    recordStatus(db, id, status, message, now);
    return { outcome: "failed", error: message };
  }
  recordStatus(db, id, "ok", null, now);
  return { outcome: "ok" };
}

function insertAccount(db: DatabaseSync, params: Extract<Params<"account.add">, { kind: "api-key" }>, now: string): Account {
  const already = readAccount(db, params.id);
  if (already !== null) return already;
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error
    ) VALUES (?, ?, 'api-key', ?, ?, 'unknown', NULL, 'stale', NULL, NULL)`,
  ).run(params.id, params.provider, params.label, params.baseUrl ?? null);
  appendEvent(db, { type: "account", ref: params.id, createdAt: now });
  const account = readAccount(db, params.id);
  if (account === null) throw new Error("account insert did not return a row");
  return account;
}

export type AccountSkip =
  | { readonly kind: "needs-sign-in"; readonly error: string }
  | { readonly kind: "quota"; readonly skipUntil: string; readonly error: string };

export function flagSkippedAccount(db: DatabaseSync, id: string, change: AccountSkip, now: string): void {
  withTransaction(db, () => {
    const row = db.prepare("SELECT status, error, skip_until FROM accounts WHERE id = ?").get(id);
    if (row === undefined) return;
    const error = clip(change.error);
    if (change.kind === "needs-sign-in") {
      if (text(row, "status") === "needs-sign-in" && textOrNull(row, "error") === error && textOrNull(row, "skip_until") === null) {
        return;
      }
      db.prepare("UPDATE accounts SET status = 'needs-sign-in', error = ?, skip_until = NULL WHERE id = ?").run(error, id);
    } else if (textOrNull(row, "skip_until") === change.skipUntil && textOrNull(row, "error") === error) {
      return;
    } else {
      db.prepare("UPDATE accounts SET skip_until = ?, error = ? WHERE id = ?").run(change.skipUntil, error, id);
    }
    appendEvent(db, { type: "account", ref: id, createdAt: now });
  });
}

/** `stale` with no model rows means the list has not been fetched. Task 1.2 owns later states. */
function recordStatus(db: DatabaseSync, id: string, status: string | undefined, error: string | null, now: string): void {
  withTransaction(db, () => {
    const row = readRow(db, id);
    if (row === undefined) return;
    const nextStatus = status ?? row.status;
    if (nextStatus === row.status && error === row.error) return;
    db.prepare("UPDATE accounts SET status = ?, error = ? WHERE id = ?").run(nextStatus, error, id);
    appendEvent(db, { type: "account", ref: id, createdAt: now });
  });
}

async function repairKey(secrets: SecretStore, id: string, apiKey: string): Promise<void> {
  try {
    const current = await secrets.get(id);
    if (current === null) await secrets.put(id, apiKey);
  } catch (error) {
    rethrowSeal(error);
  }
}

async function discardKey(secrets: SecretStore, id: string): Promise<void> {
  try {
    await secrets.delete(id);
  } catch (error) {
    if (error instanceof Error) return;
    throw new Error("the sealed store failed", { cause: error });
  }
}

function lockedError(secrets: SecretStore): MethodError {
  const reason = secrets.reason();
  const mismatch = reason.includes("does not open") || reason.includes("will not overwrite");
  return new MethodError(mismatch ? "unavailable" : "no_key_source", clip(reason.length > 0 ? reason : "no sealing key"));
}

function rethrowSeal(error: unknown): never {
  if (error instanceof MethodError) throw error;
  if (error instanceof DaemonError) {
    if (error.code === "no-key") throw new MethodError("no_key_source", clip(error.message), { cause: error });
    if (error.code === "invalid-secret" || error.code === "invalid-params") {
      throw new MethodError("invalid_params", clip(error.message), { cause: error });
    }
    throw new MethodError("unavailable", clip(error.message), { cause: error });
  }
  if (error instanceof Error) throw error;
  throw new Error("the sealed store failed", { cause: error });
}

function clip(message: string): string {
  return message.length > 2000 ? message.slice(0, 2000) : message;
}

type StoredAccount = {
  readonly id: string;
  readonly provider: string;
  readonly kind: string;
  readonly status: string;
  readonly baseUrl: string | null;
  readonly error: string | null;
};

function readRow(db: DatabaseSync, id: string): StoredAccount | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`).get(id);
  if (row === undefined) return undefined;
  return {
    id: text(row, "id"),
    provider: text(row, "provider"),
    kind: text(row, "kind"),
    status: text(row, "status"),
    baseUrl: textOrNull(row, "base_url"),
    error: textOrNull(row, "error"),
  };
}

function toAccount(row: Row): Account {
  const id = text(row, "id");
  const common = {
    id,
    label: text(row, "label"),
    status: accountStatus(text(row, "status"), id),
    skipUntil: timeOrNull(textOrNull(row, "skip_until"), id),
    error: textOrNull(row, "error"),
  };
  const kind = text(row, "kind");
  if (kind === "agent") {
    const provider = text(row, "provider");
    if (provider !== "claude" && provider !== "codex") throw new Error(`stored account ${id} has an unknown engine`);
    return { kind: "subscription", ...common, engine: provider };
  }
  if (kind !== "api-key") throw new Error(`stored account ${id} has an unknown kind`);
  const provider = HTTP_PROVIDERS.find((item) => item === text(row, "provider"));
  if (provider === undefined) throw new Error(`stored account ${id} has an unknown provider`);
  return { kind: "api-key", ...common, provider, baseUrl: textOrNull(row, "base_url") };
}

function accountStatus(value: string, id: string): Account["status"] {
  if (value === "ok" || value === "needs-sign-in" || value === "unusable" || value === "unknown") return value;
  throw new Error(`stored account ${id} has an unknown status`);
}

function timeOrNull(value: string | null, id: string): string | null {
  if (value === null) return null;
  const parsed = parse(timestamp, value);
  if (!parsed.ok) throw new Error(`stored account ${id} has a bad skip-until`);
  return parsed.value;
}
