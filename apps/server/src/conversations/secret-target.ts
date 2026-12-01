import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HTTP_PROVIDERS, parse, id as idSchema, slug as slugSchema } from "@chaeyn/maru-protocol";
import { addAccount, lockedError, readAccount, rethrowSeal } from "../accounts/accounts.js";
import { appendEvent } from "../db/database.js";
import { addConnection, findConnection, readConnector, sealConnectionSecret } from "../connectors/connectors.js";
import { noteAccountAdded } from "../models/refresh.js";
import type { Services } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";

type HttpProvider = (typeof HTTP_PROVIDERS)[number];

export type SecretTarget =
  | { readonly kind: "account"; readonly id: string; readonly provider: HttpProvider | null }
  | { readonly kind: "connector"; readonly connector: string; readonly label: string; readonly field: string };

const TARGET_FORMS = "a target is account:<id>, account:<provider>/<id>, or connector:<connector>/<label>:<field>";

export function parseSecretTarget(target: string): SecretTarget {
  const split = target.indexOf(":");
  const kind = target.slice(0, split);
  const rest = target.slice(split + 1);
  if (kind === "account") return accountTarget(rest);
  if (kind === "connector") return connectorTarget(rest);
  throw new MethodError("invalid_params", TARGET_FORMS);
}

function accountTarget(rest: string): SecretTarget {
  const slash = rest.indexOf("/");
  const provider = slash === -1 ? null : rest.slice(0, slash);
  const id = slash === -1 ? rest : rest.slice(slash + 1);
  if (!parse(idSchema, id).ok) throw new MethodError("invalid_params", TARGET_FORMS);
  if (provider === null) return { kind: "account", id, provider: null };
  if (!isHttpProvider(provider)) {
    throw new MethodError("invalid_params", `unknown provider ${provider}; use one of ${HTTP_PROVIDERS.join(", ")}`);
  }
  return { kind: "account", id, provider };
}

function connectorTarget(rest: string): SecretTarget {
  const match = /^([^/]+)\/([^:]+):(.+)$/.exec(rest);
  const [, connector, label, field] = match ?? [];
  if (connector === undefined || label === undefined || field === undefined) {
    throw new MethodError("invalid_params", TARGET_FORMS);
  }
  if (![connector, label, field].every((part) => parse(slugSchema, part).ok)) {
    throw new MethodError("invalid_params", TARGET_FORMS);
  }
  return { kind: "connector", connector, label, field };
}

function isHttpProvider(value: string): value is HttpProvider {
  return (HTTP_PROVIDERS as readonly string[]).includes(value);
}

export function assertSecretTarget(db: DatabaseSync, target: SecretTarget): void {
  if (target.kind === "account") {
    const existing = readAccount(db, target.id);
    if (existing !== null) {
      if (existing.kind !== "api-key") throw new MethodError("invalid_params", `the account ${target.id} does not take an API key`);
      return;
    }
    if (target.provider === null) {
      throw new MethodError("invalid_params", `no account ${target.id}; name a provider to add one: account:<provider>/${target.id}`);
    }
    if (target.provider === "openai-compatible") {
      throw new MethodError("invalid_params", "an openai-compatible account needs a base URL; add it in Models");
    }
    return;
  }
  const connector = readConnector(db, target.connector);
  if (connector === null) throw new MethodError("invalid_params", `no connector ${target.connector}`);
  if (connector.auth !== "key") throw new MethodError("invalid_params", `the connector ${target.connector} does not take a key`);
  const field = connector.keyFields.find((item) => item.id === target.field);
  if (field === undefined || !field.secret) {
    throw new MethodError("invalid_params", `the connector ${target.connector} has no secret field ${target.field}`);
  }
  if (findConnection(db, target.connector, target.label) !== null) return;
  const secretFields = connector.keyFields.filter((item) => item.secret);
  if (secretFields.length !== 1) {
    throw new MethodError("invalid_params", `no connection ${target.connector}/${target.label}; add it in Connectors first`);
  }
}

export async function writeSecret(
  services: Pick<Services, "db" | "secrets" | "now" | "fetch" | "mcp" | "hub"> & Parameters<typeof noteAccountAdded>[0],
  target: SecretTarget,
  label: string,
  value: string,
): Promise<void> {
  assertSecretTarget(services.db, target);
  const now = services.now().toISOString();
  if (target.kind === "account") {
    const existing = readAccount(services.db, target.id);
    if (existing === null && target.provider !== null) {
      await addAccount(
        services.db,
        services.secrets,
        { kind: "api-key", id: target.id, label: label.slice(0, 80), provider: target.provider, apiKey: value },
        now,
        services.fetch,
      );
    } else {
      if (services.secrets.locked()) throw lockedError(services.secrets);
      try {
        await services.secrets.put(target.id, value);
      } catch (error) {
        rethrowSeal(error);
      }
      appendEvent(services.db, { type: "account", ref: target.id, createdAt: now });
    }
    noteAccountAdded(services, target.id);
    return;
  }
  const connection = findConnection(services.db, target.connector, target.label);
  if (connection !== null) {
    await sealConnectionSecret(services.db, services.secrets, connection.id, target.field, value, now);
    return;
  }
  await addConnection(
    services.db,
    services.secrets,
    { id: randomUUID(), connector: target.connector, label: target.label, fields: [{ field: target.field, value }] },
    now,
    { fetch: services.fetch, mcp: services.mcp },
  );
}
