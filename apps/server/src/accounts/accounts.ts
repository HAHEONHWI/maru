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
import { agentProvider } from "../providers/agent/index.js";
import {
  Cancelled,
  DEFAULT_BASE_URL,
  providerFor,
  wireForProvider,
  type FetchLike,
  type Provider,
  type ProviderAccount,
} from "../providers/index.js";
import {
  CHATGPT_ISSUER,
  CHATGPT_SHARING_SCOPE,
  DYNAMIC_AGENT_CLIENT,
  ChatGptRefreshError,
  ChatGptSignInError,
  loadIssuerKeys,
  refreshChatGpt,
} from "./chatgpt.js";
import { OAuthError, verifyIdToken, type IdTokenClaims } from "./oauth.js";

const COLUMNS = "id, provider, kind, label, base_url, status, error, skip_until, client_id, subject";
const REFRESH_WINDOW_MS = 60_000;

/** One refresh writer per account. A rotated refresh token is presented once. */
const refreshTail = new Map<string, Promise<void>>();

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

export async function providerAccountFor(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
  options?: { readonly fetch?: FetchLike; readonly now?: Date },
): Promise<{ readonly provider: Provider; readonly account: ProviderAccount }> {
  const row = readRow(db, id);
  if (row === undefined) throw new MethodError("not_found", `no account ${id}`);
  if (row.kind === "agent") return agentAccount(row);
  if (row.kind === "chatgpt") return chatgptProviderAccount(db, secrets, row, options);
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
  fetchImpl: FetchLike,
): Promise<Account> {
  if (params.kind === "chatgpt") return addChatGpt(db, secrets, params, now, fetchImpl);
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
  const loaded = await providerAccountFor(db, secrets, id, { fetch: fetchImpl, now: new Date(now) });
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
  | { readonly kind: "unusable"; readonly error: string }
  | { readonly kind: "quota"; readonly skipUntil: string; readonly error: string };

export function flagSkippedAccount(db: DatabaseSync, id: string, change: AccountSkip, now: string): void {
  withTransaction(db, () => {
    const row = db.prepare("SELECT status, error, skip_until FROM accounts WHERE id = ?").get(id);
    if (row === undefined) return;
    const error = clip(change.error);
    if (change.kind === "needs-sign-in" || change.kind === "unusable") {
      const status = change.kind === "needs-sign-in" ? "needs-sign-in" : "unusable";
      if (text(row, "status") === status && textOrNull(row, "error") === error && textOrNull(row, "skip_until") === null) {
        return;
      }
      db.prepare("UPDATE accounts SET status = ?, error = ?, skip_until = NULL WHERE id = ?").run(status, error, id);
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
  readonly clientId: string | null;
  readonly subject: string | null;
};

type SealedChatGpt = {
  readonly v: 1;
  readonly clientId: string;
  readonly subject: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
  readonly scopes: readonly string[];
  readonly idToken: string;
  readonly idTokenIat: number;
};

function agentAccount(row: StoredAccount): { readonly provider: Provider; readonly account: ProviderAccount } {
  if (row.provider !== "claude") {
    throw new MethodError("unavailable", "Codex is not an engine of the agent wire");
  }
  return { provider: agentProvider, account: { id: row.id, provider: "claude", wire: "agent" } };
}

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
    clientId: textOrNull(row, "client_id"),
    subject: textOrNull(row, "subject"),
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
  if (kind === "chatgpt") {
    const clientId = textOrNull(row, "client_id");
    if (clientId === null || clientId.length === 0) throw new Error(`stored account ${id} has no client id`);
    return { kind: "chatgpt", ...common, clientId };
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

async function addChatGpt(
  db: DatabaseSync,
  secrets: SecretStore,
  params: Extract<Params<"account.add">, { kind: "chatgpt" }>,
  now: string,
  fetchImpl: FetchLike,
): Promise<Account> {
  if (params.clientId === DYNAMIC_AGENT_CLIENT) {
    throw new MethodError("invalid_params", "the registration sentinel is not a client id");
  }
  let claims: IdTokenClaims;
  try {
    const keys = await loadIssuerKeys(fetchImpl, CHATGPT_ISSUER);
    claims = verifyIdToken(params.idToken, {
      keys,
      issuer: CHATGPT_ISSUER,
      audience: params.clientId,
      now: new Date(now),
    });
  } catch (error) {
    throw idTokenError(error);
  }
  if (!params.scopes.includes(CHATGPT_SHARING_SCOPE)) {
    throw new MethodError("invalid_params", "the plan was not shared");
  }
  const existing = readRow(db, params.id);
  if (existing !== undefined) {
    if (existing.kind !== "chatgpt" || existing.subject !== claims.sub) {
      throw new MethodError("conflict", "the account id is already used");
    }
    const seal = await readSeal(secrets, params.id);
    if (seal !== undefined && seal.subject !== claims.sub) {
      throw new MethodError("conflict", "the account id is already used");
    }
    if (seal !== undefined && claims.iat <= seal.idTokenIat) {
      const account = readAccount(db, params.id);
      if (account === null) throw new MethodError("not_found", `no account ${params.id}`);
      return account;
    }
    await writeSeal(secrets, params.id, sealOf(params, claims));
    return replaceChatGpt(db, existing, params.clientId, claims.sub, now);
  }
  if (secrets.locked()) throw lockedError(secrets);
  await writeSeal(secrets, params.id, sealOf(params, claims));
  try {
    return withTransaction(db, () => insertChatGpt(db, params, claims.sub, now));
  } catch (error) {
    const stored = readAccount(db, params.id);
    if (stored !== null && stored.kind === "chatgpt") return stored;
    await discardKey(secrets, params.id);
    throw error;
  }
}

function insertChatGpt(
  db: DatabaseSync,
  params: Extract<Params<"account.add">, { kind: "chatgpt" }>,
  subject: string,
  now: string,
): Account {
  const already = readAccount(db, params.id);
  if (already !== null) {
    if (already.kind !== "chatgpt") throw new MethodError("conflict", "the account id is already used");
    return already;
  }
  db.prepare(
    `INSERT INTO accounts (
      id, provider, kind, label, base_url, status, skip_until, model_list_state, model_list_error, error, client_id, subject
    ) VALUES (?, 'openai', 'chatgpt', ?, NULL, 'unknown', NULL, 'stale', NULL, NULL, ?, ?)`,
  ).run(params.id, params.label, params.clientId, subject);
  appendEvent(db, { type: "account", ref: params.id, createdAt: now });
  const account = readAccount(db, params.id);
  if (account === null) throw new Error("account insert did not return a row");
  return account;
}

function replaceChatGpt(db: DatabaseSync, existing: StoredAccount, clientId: string, subject: string, now: string): Account {
  const reset = existing.status === "needs-sign-in" || existing.status === "unusable";
  const status = reset ? "unknown" : existing.status;
  const error = reset ? null : existing.error;
  withTransaction(db, () => {
    db.prepare(
      `UPDATE accounts
       SET client_id = ?, subject = ?, status = ?, error = ?,
           skip_until = CASE WHEN ? THEN NULL ELSE skip_until END
       WHERE id = ?`,
    ).run(clientId, subject, status, error, reset ? 1 : 0, existing.id);
    if (status !== existing.status || error !== existing.error || clientId !== existing.clientId) {
      appendEvent(db, { type: "account", ref: existing.id, createdAt: now });
    }
  });
  const account = readAccount(db, existing.id);
  if (account === null) throw new Error("account update did not return a row");
  return account;
}

async function chatgptProviderAccount(
  db: DatabaseSync,
  secrets: SecretStore,
  row: StoredAccount,
  options: { readonly fetch?: FetchLike; readonly now?: Date } | undefined,
): Promise<{ readonly provider: Provider; readonly account: ProviderAccount }> {
  if (row.provider !== "openai") throw new MethodError("unavailable", "this account has no adapter yet");
  if (secrets.locked()) throw lockedError(secrets);
  const fetchImpl = options?.fetch ?? fetch;
  const now = options?.now ?? new Date();
  return afterRefresh(row.id, () => loadChatGptAccount(db, secrets, row.id, fetchImpl, now));
}

async function loadChatGptAccount(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
  fetchImpl: FetchLike,
  now: Date,
): Promise<{ readonly provider: Provider; readonly account: ProviderAccount }> {
  const row = readRow(db, id);
  if (row === undefined) throw new MethodError("not_found", `no account ${id}`);
  if (row.kind !== "chatgpt" || row.provider !== "openai") {
    throw new MethodError("unavailable", "this account has no adapter yet");
  }
  if (row.status === "needs-sign-in") throw new MethodError("unavailable", "this account needs sign-in");
  const seal = await readSeal(secrets, id);
  if (seal === undefined) throw new MethodError("unavailable", "this account has no credential");
  const expiresAt = Date.parse(seal.expiresAt);
  if (Number.isFinite(expiresAt) && expiresAt - now.getTime() > REFRESH_WINDOW_MS) return planAccount(id, seal.accessToken);
  try {
    const refreshed = await refreshChatGpt(
      { clientId: seal.clientId, refreshToken: seal.refreshToken },
      { fetch: fetchImpl, issuer: CHATGPT_ISSUER, now },
    );
    const next: SealedChatGpt = {
      ...seal,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: refreshed.expiresAt,
      scopes: [...refreshed.scopes],
    };
    await writeSeal(secrets, id, next);
    return planAccount(id, next.accessToken);
  } catch (error) {
    if (error instanceof ChatGptRefreshError && error.final) {
      recordStatus(db, id, "needs-sign-in", clip(error.message), now.toISOString());
      throw new MethodError("unavailable", "this account needs sign-in", { cause: error });
    }
    if (error instanceof ChatGptRefreshError && error.code === "invalid_client") {
      recordStatus(db, id, "unusable", clip(error.message), now.toISOString());
      throw new MethodError("unavailable", "the ChatGPT client configuration is unusable", { cause: error });
    }
    return planAccount(id, seal.accessToken);
  }
}

function planAccount(id: string, apiKey: string): { readonly provider: Provider; readonly account: ProviderAccount } {
  return {
    provider: providerFor("responses"),
    account: {
      id,
      provider: "openai",
      wire: "responses",
      baseUrl: DEFAULT_BASE_URL.openai,
      apiKey,
      plan: true,
    },
  };
}

function afterRefresh<T>(id: string, work: () => Promise<T>): Promise<T> {
  const previous = refreshTail.get(id) ?? Promise.resolve();
  const run = previous.then(work, work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  refreshTail.set(id, settled);
  void settled.then(() => {
    if (refreshTail.get(id) === settled) refreshTail.delete(id);
  });
  return run;
}

function sealOf(params: Extract<Params<"account.add">, { kind: "chatgpt" }>, claims: IdTokenClaims): SealedChatGpt {
  return {
    v: 1,
    clientId: params.clientId,
    subject: claims.sub,
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
    expiresAt: params.expiresAt,
    scopes: [...params.scopes],
    idToken: params.idToken,
    idTokenIat: claims.iat,
  };
}

async function writeSeal(secrets: SecretStore, id: string, seal: SealedChatGpt): Promise<void> {
  try {
    await secrets.put(id, JSON.stringify(seal));
  } catch (error) {
    rethrowSeal(error);
  }
}

async function readSeal(secrets: SecretStore, id: string): Promise<SealedChatGpt | undefined> {
  if (secrets.locked()) throw lockedError(secrets);
  let raw: string | null;
  try {
    raw = await secrets.get(id);
  } catch (error) {
    rethrowSeal(error);
  }
  if (raw === null) return undefined;
  return parseSeal(raw);
}

function parseSeal(raw: string): SealedChatGpt | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.v !== 1) return undefined;
  const scopes = value.scopes;
  if (
    typeof value.clientId !== "string" ||
    typeof value.subject !== "string" ||
    typeof value.accessToken !== "string" ||
    typeof value.refreshToken !== "string" ||
    typeof value.expiresAt !== "string" ||
    typeof value.idToken !== "string" ||
    typeof value.idTokenIat !== "number" ||
    !Number.isFinite(value.idTokenIat) ||
    !Array.isArray(scopes) ||
    scopes.some((scope) => typeof scope !== "string")
  ) {
    return undefined;
  }
  return {
    v: 1,
    clientId: value.clientId,
    subject: value.subject,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    expiresAt: value.expiresAt,
    scopes: scopes.filter((scope): scope is string => typeof scope === "string"),
    idToken: value.idToken,
    idTokenIat: value.idTokenIat,
  };
}

function idTokenError(error: unknown): MethodError {
  if (error instanceof OAuthError || error instanceof ChatGptSignInError) {
    return new MethodError("invalid_params", clip(error.message), { cause: error });
  }
  return new MethodError("invalid_params", "the ID token is not valid", { cause: error });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
