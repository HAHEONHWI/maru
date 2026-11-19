import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  connection as connectionSchema,
  connectionTool as connectionToolSchema,
  connector as connectorSchema,
  isPlainObject,
  parse,
  type Connection,
  type Connector,
  type ConnectorTarget,
  type KeyField,
  type Params,
  type Result,
  type SettingValue,
} from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { int, json, text, textOrNull, type Row } from "../db/rows.js";
import { DaemonError } from "../daemon/errors.js";
import { MethodError } from "../protocol/errors.js";
import type { SecretStore } from "../secrets/store.js";

const CONNECTOR_COLUMNS =
  "id, title, plugin_id, transport, url, command, args, cwd, auth, key_fields, guidelines, tool_rules, trust_read_only, default_connection_id, enabled";

const CONNECTION_COLUMNS =
  "id, connector_id, label, state, detail, issuer, client_id, granted_scopes, settings, notes, tools, tools_fetched_at, last_error, created_at";

const MAX_BLOB_CHARS = 8192;

export interface McpToolList {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly effect: "read" | "write" | "send" | "irreversible";
}

export interface McpClient {
  listTools(input: {
    readonly target: ConnectorTarget;
    readonly auth: "key" | "none";
    readonly headers: Readonly<Record<string, string>>;
    readonly env: Readonly<Record<string, string>>;
  }): Promise<
    | { readonly ok: true; readonly tools: readonly McpToolList[] }
    | { readonly ok: false; readonly unavailable: true }
    | { readonly ok: false; readonly error: string }
  >;
}

export const unavailableMcpClient: McpClient = {
  listTools() {
    return Promise.resolve({ ok: false, unavailable: true });
  },
};

/** sha256 hex of canonical JSON. Objects use sorted keys, arrays keep order, and undefined is rejected. */
export function definitionHash(tool: {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: unknown;
}): string {
  const body = canonicalJson({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
  });
  return createHash("sha256").update(body).digest("hex");
}

export function listConnectors(db: DatabaseSync): { connectors: Connector[] } {
  const connectors = db
    .prepare(`SELECT ${CONNECTOR_COLUMNS} FROM connectors ORDER BY id`)
    .all()
    .map((row) => toConnector(db, row));
  return { connectors };
}

export function readConnector(db: DatabaseSync, id: string): Connector | null {
  const row = db.prepare(`SELECT ${CONNECTOR_COLUMNS} FROM connectors WHERE id = ?`).get(id);
  return row === undefined ? null : toConnector(db, row);
}

export function readConnection(db: DatabaseSync, id: string): Connection | null {
  const row = db.prepare(`SELECT ${CONNECTION_COLUMNS} FROM connections WHERE id = ?`).get(id);
  return row === undefined ? null : toConnection(row);
}

export function addConnector(db: DatabaseSync, params: Params<"connector.add">, now: string): Connector {
  const existing = readConnector(db, params.id);
  if (existing !== null) return existing;
  const keyFields = params.keyFields ?? [];
  assertDistinctFields(keyFields);
  assertAuthFields(params.auth, keyFields);
  if (params.target.transport === "http") assertRemoteUrl(params.target.url);
  return withTransaction(db, () => {
    const again = readConnector(db, params.id);
    if (again !== null) return again;
    insertConnector(db, params, keyFields);
    appendEvent(db, { type: "connector", ref: params.id, createdAt: now });
    return mustConnector(db, params.id);
  });
}

export function updateConnector(db: DatabaseSync, params: Params<"connector.update">, now: string): Connector {
  const current = readConnector(db, params.id);
  if (current === null) throw new MethodError("not_found", `no connector ${params.id}`);
  if (
    params.enabled === undefined &&
    params.guidelines === undefined &&
    params.toolRules === undefined &&
    params.trustReadOnly === undefined
  ) {
    throw new MethodError("invalid_params", "connector update needs a field to change");
  }
  const enabled = params.enabled ?? current.enabled;
  const guidelines = params.guidelines ?? current.guidelines;
  const toolRules = params.toolRules ?? current.toolRules;
  const trustReadOnly = params.trustReadOnly ?? current.trustReadOnly;
  const changed =
    enabled !== current.enabled ||
    guidelines !== current.guidelines ||
    trustReadOnly !== current.trustReadOnly ||
    canonicalJson(toolRules) !== canonicalJson(current.toolRules);
  if (!changed) return current;
  withTransaction(db, () => {
    db.prepare(
      "UPDATE connectors SET enabled = ?, guidelines = ?, tool_rules = ?, trust_read_only = ? WHERE id = ?",
    ).run(enabled ? 1 : 0, guidelines, JSON.stringify(toolRules), trustReadOnly ? 1 : 0, params.id);
    appendEvent(db, { type: "connector", ref: params.id, createdAt: now });
  });
  return mustConnector(db, params.id);
}

export async function removeConnector(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
  now: string,
): Promise<Record<string, never>> {
  const current = readConnector(db, id);
  if (current === null) return {};
  const ids = current.connections.map((connection) => connection.id);
  await deleteSealed(secrets, ids, hasSecret(current));
  withTransaction(db, () => {
    if (readConnector(db, id) === null) return;
    db.prepare("UPDATE connectors SET default_connection_id = NULL WHERE id = ?").run(id);
    for (const connectionId of ids) {
      db.prepare("DELETE FROM connections WHERE id = ?").run(connectionId);
      appendEvent(db, { type: "connection", ref: connectionId, createdAt: now });
    }
    db.prepare("DELETE FROM connectors WHERE id = ?").run(id);
    appendEvent(db, { type: "connector", ref: id, createdAt: now });
  });
  return {};
}

export async function addConnection(
  db: DatabaseSync,
  secrets: SecretStore,
  params: Params<"connection.add">,
  now: string,
): Promise<Connection> {
  const connector = readConnector(db, params.connector);
  if (connector === null) throw new MethodError("not_found", `no connector ${params.connector}`);
  if (connector.auth === "oauth" || connector.auth === "local") refuseLaterAuth(connector.auth);
  const existing = readConnection(db, params.id);
  if (existing !== null) {
    await repairBlob(secrets, connector, existing.id, params.fields ?? []);
    return existing;
  }
  if (accountExists(db, params.id)) throw new MethodError("conflict", "that id is already an account");
  if (labelTaken(db, params.connector, params.label, null)) {
    throw new MethodError("conflict", "that label is already used");
  }
  if (connector.auth === "none") {
    if ((params.fields ?? []).length > 0) {
      throw new MethodError("invalid_params", "a connection with no auth takes no fields");
    }
    return insertConnection(db, params, [], "loading", now);
  }
  const split = splitFields(connector.keyFields, params.fields ?? []);
  await sealFields(secrets, connector, params.id, split.secret);
  try {
    return insertConnection(db, params, split.plain, "needs_auth", now);
  } catch (error) {
    const stored = readConnection(db, params.id);
    if (stored !== null) return stored;
    await discardSecret(secrets, params.id);
    if (isUnique(error)) throw new MethodError("conflict", "that label is already used");
    throw error;
  }
}

export function updateConnection(db: DatabaseSync, params: Params<"connection.update">, now: string): Connection {
  const current = readConnection(db, params.id);
  if (current === null) throw new MethodError("not_found", `no connection ${params.id}`);
  const connector = readConnector(db, current.connector);
  if (connector === null) throw new Error(`connection ${params.id} has no connector`);
  const label = params.label ?? current.label;
  if (params.label !== undefined && labelTaken(db, current.connector, params.label, current.id)) {
    throw new MethodError("conflict", "that label is already used");
  }
  const notes = params.notes ?? current.notes;
  const settings = params.settings === undefined ? current.settings : plainSettings(connector, params.settings);
  const fieldsChanged =
    label !== current.label || notes !== current.notes || canonicalJson(settings) !== canonicalJson(current.settings);
  const defaultChanged = params.default === true && connector.defaultConnection !== current.id;
  if (!fieldsChanged && !defaultChanged) return current;
  withTransaction(db, () => {
    if (fieldsChanged) {
      db.prepare("UPDATE connections SET label = ?, notes = ?, settings = ? WHERE id = ?").run(
        label,
        notes,
        JSON.stringify(settings),
        current.id,
      );
      appendEvent(db, { type: "connection", ref: current.id, createdAt: now });
    }
    if (defaultChanged) {
      db.prepare("UPDATE connectors SET default_connection_id = ? WHERE id = ?").run(current.id, current.connector);
      appendEvent(db, { type: "connector", ref: current.connector, createdAt: now });
    }
  });
  const stored = readConnection(db, params.id);
  if (stored === null) throw new Error("connection update lost the row");
  return stored;
}

export async function removeConnection(
  db: DatabaseSync,
  secrets: SecretStore,
  id: string,
  now: string,
): Promise<Record<string, never>> {
  const current = readConnection(db, id);
  if (current === null) return {};
  const connector = readConnector(db, current.connector);
  if (connector === null) throw new Error(`connection ${id} has no connector`);
  await deleteSealed(secrets, [id], hasSecret(connector));
  withTransaction(db, () => {
    const row = readConnection(db, id);
    if (row === null) return;
    const owner = readConnector(db, row.connector);
    if (owner === null) throw new Error(`connection ${id} has no connector`);
    const wasDefault = owner.defaultConnection === id;
    if (wasDefault) {
      const oldest = db
        .prepare("SELECT id FROM connections WHERE connector_id = ? AND id <> ? ORDER BY created_at, id LIMIT 1")
        .get(row.connector, id);
      const next = oldest === undefined ? null : text(oldest, "id");
      db.prepare("UPDATE connectors SET default_connection_id = ? WHERE id = ?").run(next, row.connector);
    }
    db.prepare("DELETE FROM connections WHERE id = ?").run(id);
    appendEvent(db, { type: "connection", ref: id, createdAt: now });
    if (wasDefault) appendEvent(db, { type: "connector", ref: row.connector, createdAt: now });
  });
  return {};
}

export async function testConnection(
  db: DatabaseSync,
  secrets: SecretStore,
  mcp: McpClient,
  id: string,
  now: string,
): Promise<Result<"connection.test">> {
  const current = readConnection(db, id);
  if (current === null) throw new MethodError("not_found", `no connection ${id}`);
  const connector = readConnector(db, current.connector);
  if (connector === null) throw new Error(`connection ${id} has no connector`);
  if (connector.auth === "oauth" || connector.auth === "local") refuseLaterAuth(connector.auth);
  const material = await loadMaterial(secrets, connector, current);
  let listed: Awaited<ReturnType<McpClient["listTools"]>>;
  try {
    listed = await mcp.listTools({
      target: connector.target,
      auth: connector.auth,
      headers: material.headers,
      env: material.env,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "the MCP client failed";
    return failTest(db, id, redact(message, material.secrets), now);
  }
  if (!listed.ok) {
    if ("unavailable" in listed) return { outcome: "failed", error: "the MCP client is not available yet" };
    return failTest(db, id, redact(listed.error, material.secrets), now);
  }
  const accepted = acceptTools(listed.tools, material.secrets);
  if (!accepted.ok) return failTest(db, id, accepted.error, now);
  withTransaction(db, () => {
    db.prepare(
      "UPDATE connections SET state = 'connected', detail = NULL, last_error = NULL, tools = ?, tools_fetched_at = ? WHERE id = ?",
    ).run(JSON.stringify(accepted.tools), now, id);
    appendEvent(db, { type: "connection", ref: id, createdAt: now });
  });
  return { outcome: "ok", tools: accepted.tools.length };
}

function insertConnector(db: DatabaseSync, params: Params<"connector.add">, keyFields: readonly KeyField[]): void {
  const target = params.target;
  const http = target.transport === "http";
  db.prepare(
    `INSERT INTO connectors (
      id, title, plugin_id, transport, url, command, args, cwd, auth,
      key_fields, guidelines, tool_rules, trust_read_only, default_connection_id, enabled
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1)`,
  ).run(
    params.id,
    params.title,
    target.transport,
    http ? target.url : null,
    http ? null : target.command,
    http ? null : JSON.stringify(target.args),
    http ? null : target.cwd,
    params.auth,
    JSON.stringify(keyFields),
    params.guidelines ?? "",
    JSON.stringify(params.toolRules ?? []),
    params.trustReadOnly === true ? 1 : 0,
  );
}

function insertConnection(
  db: DatabaseSync,
  params: Params<"connection.add">,
  plain: readonly SettingValue[],
  state: "loading" | "needs_auth",
  now: string,
): Connection {
  return withTransaction(db, () => {
    const already = readConnection(db, params.id);
    if (already !== null) return already;
    const before = db
      .prepare("SELECT count(*) AS n FROM connections WHERE connector_id = ?")
      .get(params.connector);
    const existingCount = before === undefined ? 0 : int(before, "n");
    db.prepare(
      `INSERT INTO connections (
        id, connector_id, label, state, detail, issuer, client_id, granted_scopes, settings, notes,
        tools, tools_fetched_at, last_error, created_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, '[]', ?, '', '[]', NULL, NULL, ?)`,
    ).run(params.id, params.connector, params.label, state, JSON.stringify(plain), now);
    appendEvent(db, { type: "connection", ref: params.id, createdAt: now });
    if (existingCount === 0) {
      db.prepare("UPDATE connectors SET default_connection_id = ? WHERE id = ?").run(params.id, params.connector);
      appendEvent(db, { type: "connector", ref: params.connector, createdAt: now });
    }
    return mustConnection(db, params.id);
  });
}

async function sealFields(
  secrets: SecretStore,
  connector: Connector,
  id: string,
  secret: Readonly<Record<string, string>>,
): Promise<void> {
  if (!hasSecret(connector)) return;
  const blob = secretBlob(connector.keyFields, secret);
  if (blob.length > MAX_BLOB_CHARS) throw new MethodError("invalid_params", "the sealed fields are too long");
  if (secrets.locked()) throw lockedError(secrets);
  try {
    await secrets.put(connectionSecretId(id), blob);
  } catch (error) {
    rethrowSeal(error);
  }
}

async function repairBlob(
  secrets: SecretStore,
  connector: Connector,
  id: string,
  fields: readonly SettingValue[],
): Promise<void> {
  if (!hasSecret(connector) || secrets.locked()) return;
  let current: string | null;
  try {
    current = await secrets.get(connectionSecretId(id));
  } catch (error) {
    rethrowSeal(error);
  }
  if (current !== null) return;
  const split = trySplit(connector.keyFields, fields);
  if (split === undefined) return;
  await sealFields(secrets, connector, id, split.secret);
}

async function deleteSealed(secrets: SecretStore, ids: readonly string[], needed: boolean): Promise<void> {
  if (!needed || ids.length === 0) return;
  if (secrets.locked()) throw lockedError(secrets);
  for (const id of ids) {
    try {
      await secrets.delete(connectionSecretId(id));
    } catch (error) {
      rethrowSeal(error);
    }
  }
}

async function discardSecret(secrets: SecretStore, id: string): Promise<void> {
  try {
    await secrets.delete(connectionSecretId(id));
  } catch (error) {
    if (error instanceof Error) return;
    throw new Error("the sealed store failed", { cause: error });
  }
}

interface Split {
  readonly plain: SettingValue[];
  readonly secret: Readonly<Record<string, string>>;
}

function splitFields(keyFields: readonly KeyField[], fields: readonly SettingValue[]): Split {
  const parsed = trySplit(keyFields, fields);
  if (parsed === undefined) throw new MethodError("invalid_params", "the fields do not match this connector");
  return parsed;
}

function trySplit(keyFields: readonly KeyField[], fields: readonly SettingValue[]): Split | undefined {
  const seen = new Set<string>();
  const byId = new Map(keyFields.map((field) => [field.id, field]));
  const secret: Record<string, string> = {};
  const plain: SettingValue[] = [];
  for (const item of fields) {
    if (seen.has(item.field)) return undefined;
    seen.add(item.field);
    const defined = byId.get(item.field);
    if (defined === undefined) return undefined;
    if (defined.secret) secret[defined.id] = item.value;
    else plain.push({ field: item.field, value: item.value });
  }
  for (const field of keyFields) {
    if (field.secret && !Object.hasOwn(secret, field.id)) return undefined;
  }
  return { plain, secret };
}

function plainSettings(connector: Connector, settings: readonly SettingValue[]): SettingValue[] {
  const seen = new Set<string>();
  const byId = new Map(connector.keyFields.map((field) => [field.id, field]));
  const next: SettingValue[] = [];
  for (const item of settings) {
    if (seen.has(item.field)) throw new MethodError("invalid_params", "a field is repeated");
    seen.add(item.field);
    const defined = byId.get(item.field);
    if (defined === undefined) throw new MethodError("invalid_params", "unknown field");
    if (defined.secret) throw new MethodError("invalid_params", "a secret field cannot be a setting");
    next.push({ field: item.field, value: item.value });
  }
  return next;
}

function secretBlob(keyFields: readonly KeyField[], secret: Readonly<Record<string, string>>): string {
  const fields: Record<string, string> = {};
  for (const field of keyFields) {
    if (!field.secret) continue;
    const value = secret[field.id];
    if (value !== undefined) fields[field.id] = value;
  }
  return JSON.stringify({ v: 1, fields });
}

interface Material {
  readonly headers: Record<string, string>;
  readonly env: Record<string, string>;
  readonly secrets: readonly string[];
}

async function loadMaterial(secrets: SecretStore, connector: Connector, connection: Connection): Promise<Material> {
  const values = new Map<string, string>();
  const hidden: string[] = [];
  if (connector.auth === "key" && hasSecret(connector)) {
    if (secrets.locked()) throw lockedError(secrets);
    let blob: string | null;
    try {
      blob = await secrets.get(connectionSecretId(connection.id));
    } catch (error) {
      rethrowSeal(error);
    }
    if (blob === null) throw new MethodError("unavailable", "this connection has no key");
    const sealed = readBlob(blob);
    for (const field of connector.keyFields) {
      if (!field.secret) continue;
      const value = sealed[field.id];
      if (value === undefined) throw new MethodError("unavailable", "this connection has no key");
      values.set(field.id, value);
      hidden.push(value);
    }
  }
  for (const setting of connection.settings) values.set(setting.field, setting.value);
  const headers: Record<string, string> = {};
  const env: Record<string, string> = {};
  for (const field of connector.keyFields) {
    const value = values.get(field.id);
    if (value === undefined) continue;
    if (field.where === "header") headers[field.name] = value;
    else env[field.name] = value;
  }
  return { headers, env, secrets: hidden };
}

function readBlob(blob: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(blob) as unknown;
  } catch {
    throw new MethodError("unavailable", "this connection has no key");
  }
  if (!isPlainObject(parsed) || parsed.v !== 1 || !isPlainObject(parsed.fields)) {
    throw new MethodError("unavailable", "this connection has no key");
  }
  const fields: Record<string, string> = {};
  for (const key of Object.keys(parsed.fields)) {
    const value = parsed.fields[key];
    if (typeof value !== "string") throw new MethodError("unavailable", "this connection has no key");
    fields[key] = value;
  }
  return fields;
}

function failTest(db: DatabaseSync, id: string, error: string, now: string): Result<"connection.test"> {
  const message = clip(error);
  withTransaction(db, () => {
    db.prepare("UPDATE connections SET state = 'error', detail = NULL, last_error = ? WHERE id = ?").run(message, id);
    appendEvent(db, { type: "connection", ref: id, createdAt: now });
  });
  return { outcome: "failed", error: message };
}

function acceptTools(
  tools: readonly McpToolList[],
  secrets: readonly string[],
): { readonly ok: true; readonly tools: Connection["tools"] } | { readonly ok: false; readonly error: string } {
  if (tools.length > 200) return { ok: false, error: "the server returned too many tools" };
  const stored: Connection["tools"][number][] = [];
  for (const tool of tools) {
    const name = redact(tool.name, secrets);
    const title = redact(tool.title, secrets);
    const description = redact(tool.description, secrets);
    const inputSchema = redactValue(tool.inputSchema, secrets);
    let hash: string;
    try {
      hash = definitionHash({ name, title, description, inputSchema });
    } catch (error) {
      const message = error instanceof Error ? error.message : "a tool from the server was not valid";
      return { ok: false, error: redact(message, secrets) };
    }
    const parsed = parse(connectionToolSchema, {
      name,
      title,
      description,
      inputSchema,
      effect: tool.effect,
      definitionHash: hash,
    });
    if (!parsed.ok) return { ok: false, error: "a tool from the server was not valid" };
    stored.push(parsed.value);
  }
  return { ok: true, tools: stored };
}

function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redact(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets));
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) out[redact(key, secrets)] = redactValue(value[key], secrets);
  return out;
}

function redact(message: string, secrets: readonly string[]): string {
  const needles = secrets.filter((secret) => secret.length >= 4).sort((left, right) => right.length - left.length);
  let out = message;
  for (const needle of needles) out = out.split(needle).join("[redacted]");
  return out;
}

function assertRemoteUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new MethodError("invalid_params", "a remote URL must be https, or http on localhost");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new MethodError("invalid_params", "the URL must not include a username or password");
  }
  const hostname = parsed.hostname.replaceAll("[", "").replaceAll("]", "");
  const loopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  if (parsed.protocol === "https:" && hostname.length > 0) return;
  if (parsed.protocol === "http:" && loopback) return;
  throw new MethodError("invalid_params", "a remote URL must be https, or http on localhost");
}

function assertAuthFields(auth: Connector["auth"], fields: readonly KeyField[]): void {
  if (auth === "key" && fields.length === 0) {
    throw new MethodError("invalid_params", "a key connector needs at least one field");
  }
  if (auth === "none" && fields.length > 0) {
    throw new MethodError("invalid_params", "a connector with no auth cannot have key fields");
  }
}

function assertDistinctFields(fields: readonly KeyField[]): void {
  const ids = new Set(fields.map((field) => field.id));
  if (ids.size !== fields.length) throw new MethodError("invalid_params", "key field ids must be unique");
}

function refuseLaterAuth(auth: "oauth" | "local"): never {
  if (auth === "oauth") throw new MethodError("unavailable", "oauth sign-in is not available yet");
  throw new MethodError("unavailable", "local sign-in is not available yet");
}

function hasSecret(connector: Connector): boolean {
  return connector.keyFields.some((field) => field.secret);
}

/** Seal key for a connection. The slash cannot appear in an account id. */
function connectionSecretId(id: string): string {
  return `connection/${id}`;
}

function accountExists(db: DatabaseSync, id: string): boolean {
  return db.prepare("SELECT id FROM accounts WHERE id = ?").get(id) !== undefined;
}

function labelTaken(db: DatabaseSync, connectorId: string, label: string, exceptId: string | null): boolean {
  const row = db.prepare("SELECT id FROM connections WHERE connector_id = ? AND label = ?").get(connectorId, label);
  if (row === undefined) return false;
  return text(row, "id") !== exceptId;
}

function isUnique(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint failed");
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

function mustConnector(db: DatabaseSync, id: string): Connector {
  const connector = readConnector(db, id);
  if (connector === null) throw new Error("connector insert did not return a row");
  return connector;
}

function mustConnection(db: DatabaseSync, id: string): Connection {
  const connection = readConnection(db, id);
  if (connection === null) throw new Error("connection insert did not return a row");
  return connection;
}

function toConnector(db: DatabaseSync, row: Row): Connector {
  const id = text(row, "id");
  const connections = db
    .prepare(`SELECT ${CONNECTION_COLUMNS} FROM connections WHERE connector_id = ? ORDER BY created_at, id`)
    .all(id)
    .map((entry) => toConnection(entry));
  const parsed = parse(connectorSchema, {
    id,
    title: text(row, "title"),
    plugin: textOrNull(row, "plugin_id"),
    target: targetOf(row),
    auth: text(row, "auth"),
    keyFields: json(row, "key_fields"),
    guidelines: text(row, "guidelines"),
    toolRules: json(row, "tool_rules"),
    trustReadOnly: int(row, "trust_read_only") === 1,
    defaultConnection: textOrNull(row, "default_connection_id"),
    enabled: int(row, "enabled") === 1,
    connections,
  });
  if (!parsed.ok) throw new Error(`stored connector ${id} is invalid`);
  return parsed.value;
}

function toConnection(row: Row): Connection {
  const id = text(row, "id");
  const parsed = parse(connectionSchema, {
    id,
    connector: text(row, "connector_id"),
    label: text(row, "label"),
    state: text(row, "state"),
    detail: textOrNull(row, "detail"),
    issuer: textOrNull(row, "issuer"),
    clientId: textOrNull(row, "client_id"),
    scopes: json(row, "granted_scopes"),
    settings: json(row, "settings"),
    notes: text(row, "notes"),
    tools: json(row, "tools"),
    toolsFetchedAt: textOrNull(row, "tools_fetched_at"),
    lastError: textOrNull(row, "last_error"),
    createdAt: text(row, "created_at"),
  });
  if (!parsed.ok) throw new Error(`stored connection ${id} is invalid`);
  return parsed.value;
}

function targetOf(row: Row): unknown {
  const transport = text(row, "transport");
  if (transport === "http") return { transport, url: text(row, "url") };
  if (transport === "stdio") {
    return {
      transport,
      command: text(row, "command"),
      args: json(row, "args"),
      cwd: textOrNull(row, "cwd"),
    };
  }
  throw new Error(`stored connector ${text(row, "id")} has an unknown transport`);
}

function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("json number must be finite");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  throw new Error("json value is not supported");
}
